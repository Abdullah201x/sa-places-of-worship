// Build the same primary navigation into every Vite entry, including pages
// that must remain navigable before their data scripts finish loading.
const routes = [
  ['map', 'الخريطة', 'Map'], ['review', 'المراجعة', 'Review'],
  ['qa', 'الجودة', 'QA'], ['changes', 'التغييرات', 'Changes'],
  ['tasks', 'الحملات', 'Tasks'], ['data', 'البيانات', 'Data'], ['community', 'المجتمع', 'Community'],
];
const resources = [
  ['start', 'ابدأ هنا', 'Get started'], ['guides', 'أدلة الرسم', 'Mapping guides'],
  ['tags', 'دليل الوسوم', 'Tag directory'], ['about', 'عن منارة', 'About Manara'],
  ['privacy', 'الخصوصية', 'Privacy'],
];
const bilingual = (ar, en) => `<span data-lang="ar">${ar}</span><span data-lang="en">${en}</span>`;
const brand = `<a href="/" class="topbar-brand sign"><span class="sign-names"><span lang="ar">منارة</span><span lang="en">Manara</span></span></a>`;
const community = `<a class="topbar-tab community-link" href="https://saudiosm.org">${bilingual('مجتمع أوبن ستريت ماب السعودية', 'OpenStreetMap Saudi Arabia')}</a>`;

function navigation(page) {
  const item = ([key, ar, en]) => {
    const body = bilingual(ar, en);
    const active = page === key ? ' active' : '';
    if (page === 'map' && ['map', 'review', 'qa', 'changes'].includes(key)) {
      return `<button class="topbar-tab${active}" type="button" id="tab-workspace-${key}" data-workspace="${key}">${body}</button>`;
    }
    return `<a class="topbar-tab${active}" href="/${key === 'map' ? '' : key}"${active ? ' aria-current="page"' : ''}>${body}</a>`;
  };
  const more = resources.some(([key]) => key === page) ? ' active' : '';
  return `<div class="topbar-start">${brand}
    <nav class="topbar-tabs" aria-label="الأقسام الرئيسية">${routes.map(item).join('')}</nav>
    <button class="topbar-tab more-link${more}" popovertarget="resources-menu">${bilingual('المزيد', 'More')}&nbsp;<svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="m1 1 5 5 5-5"/></svg></button>
    <nav id="resources-menu" aria-label="المزيد" popover><div class="small-routes">${routes.slice(4).map(item).join('')}</div>${resources.map(item).join('')}${community}</nav>
  </div>`;
}

export const siteNavigation = {
  name: 'manara-navigation',
  transformIndexHtml: {
    order: 'pre',
    handler(html, ctx) {
      const name = ctx.filename.split(/[\\/]/).pop().replace('.html', '');
      return html.replace('<!-- site-navigation -->', navigation(name === 'index' ? 'map' : name));
    },
  },
};
