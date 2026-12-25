import { metres } from './review_queue.js';

const EPSILON = 1e-9;

function worth(task, from) {
  return task.score - 2 * (metres(task, from) / 1000);
}

export function nextPlace(tasks, from) {
  if (!tasks.length) return null;
  if (!from || !Number.isFinite(from.lon) || !Number.isFinite(from.lat)) return tasks[0];
  let best = tasks[0];
  let bestWorth = worth(best, from);
  for (let i = 1; i < tasks.length; i++) {
    const task = tasks[i];
    const candidate = worth(task, from);
    if (candidate > bestWorth + EPSILON) {
      best = task;
      bestWorth = candidate;
    }
  }
  return best;
}
