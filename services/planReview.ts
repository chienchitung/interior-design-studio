import type { EmptySpaceLayout, EmptySpaceOpening, EmptySpaceWall } from '../types';

export type PendingReviewItem = {
  type: 'wall' | 'opening';
  id: string;
  label: string;
  priority: boolean;
};

export const reviewStatus = (item: EmptySpaceWall | EmptySpaceOpening) =>
  item.reviewStatus ?? (item.confidence === 1 ? 'confirmed' : 'pending');

// A short review only changes the order and scope of the checklist. Locking
// still requires explicit confirmation of every pending wall and opening.
export function planReview(layout: Pick<EmptySpaceLayout, 'walls' | 'openings' | 'issues'>) {
  const flagged = new Set(
    layout.issues
      .filter((issue) => issue.targetId && issue.severity !== 'info')
      .map((issue) => issue.targetType + '/' + issue.targetId),
  );
  const all: PendingReviewItem[] = [];
  const add = (item: EmptySpaceWall | EmptySpaceOpening, index: number) => {
    if (reviewStatus(item) !== 'pending') return;
    const type = 'type' in item ? 'opening' : 'wall';
    const name = 'type' in item ? (item.type === 'door' ? '門口' : '窗戶') : '牆線';
    all.push({
      type,
      id: item.id,
      label: name + ' ' + (index + 1),
      priority: (item.confidence ?? 0) < 0.56 || flagged.has(type + '/' + item.id),
    });
  };
  layout.walls.forEach(add);
  layout.openings.forEach(add);
  return { all, priority: all.filter((item) => item.priority) };
}
