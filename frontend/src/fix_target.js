// Which OSM object an edit belongs on. Kept free of map/app imports so light
// pages (/start) share the rule with the editor.
export function osmTypeOf(props) {
  if (props.osm_type) return props.osm_type;
  if (props.geom_type === 'Point') return 'node';
  if (props.geom_type === 'Relation') return 'relation';
  return 'way';
}

export function fixTarget(props, fix) {
  const target = typeof fix.target === 'function' ? fix.target(props) : fix.target;
  if (target === 'poi' && props.poi_node_id) {
    return { type: 'node', id: props.poi_node_id, expectedVersion: props._editedNodeVersion || props.poi_node_version };
  }
  return { type: osmTypeOf(props), id: props.osm_id, expectedVersion: props._editedVersion || props.version };
}
