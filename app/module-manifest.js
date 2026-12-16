export const HOME_MODULES = [
  'app/features/home/index.js',
  'app/features/home/growth-list.js',
  'app/features/home/recommendations.js',
  'app/features/home/message-board.js',
  'app/features/home/announcements.js',
  'app/features/home/company-duty.js',
  'app/features/home/daily-joke.js',
  'app/features/home/daily-quiz.js',
  'app/features/home/quiz-bank.js',
  'app/features/home/daily-nonsense.js',
  'app/features/home/haven-news.js'
];

export const B1F_MODULES = [
  'app/features/b1f/index.js',
  'app/features/b1f/local-workflows.js',
  'app/features/b1f/shared-store.js',
  'app/features/b1f/product-management.js',
  'app/features/b1f/site-materials.js'
];

export const PROGRESS_MODULES = [
  'app/features/construction-progress/index.js',
  'app/features/construction-progress/daily-logs.js',
  'app/features/construction-progress/meeting-logs.js',
  'app/features/construction-progress/todos.js',
  'app/features/construction-progress/private-notes.js',
  'app/features/construction-progress/schedule-grid.js',
  'app/features/construction-progress/gantt/gantt-data.js',
  'app/features/construction-progress/gantt/gantt-operations.js',
  'app/features/construction-progress/gantt/gantt-store.js',
  'app/features/construction-progress/gantt/gantt-render.js',
  'app/features/construction-progress/gantt/gantt-history.js',
  'app/features/construction-progress/gantt/gantt-interaction.js',
  'app/features/construction-progress/gantt/gantt-stages.js',
  'app/features/construction-progress/gantt/gantt-export.js',
  'app/features/construction-progress/gantt/gantt-report.js',
  'app/features/construction-progress/gantt/gantt.js'
];

const DESIGN_GUIDE_MODULES = [
  'app/features/design-guide/store.js',
  'app/features/design-guide/index.js',
  'app/features/design-guide/manage.js'
];

export const MODULE_ORDER = [
  'app/shared/firebase-config.js',
  'app/shared/core.js',
  'app/shared/auth-shell.js',
  ...B1F_MODULES,
  'app/shared/render-router.js',
  ...HOME_MODULES.slice(0, -1),
  'app/features/project-overview/index.js',
  'app/features/design-progress/index.js',
  ...DESIGN_GUIDE_MODULES,
  ...PROGRESS_MODULES,
  'app/features/construction-guide/index.js',
  'app/features/vendors/index.js',
  'app/features/members/index.js',
  'app/shared/projects.js',
  'app/shared/project-progress.js',
  HOME_MODULES.at(-1)
];

export const FEATURE_MODULES = {
  home: HOME_MODULES,
  overview: [...B1F_MODULES, 'app/features/project-overview/index.js', 'app/features/design-progress/index.js', ...PROGRESS_MODULES],
  design: ['app/features/design-progress/index.js', ...PROGRESS_MODULES],
  'design-guide': DESIGN_GUIDE_MODULES,
  progress: ['app/features/design-progress/index.js', ...PROGRESS_MODULES],
  bible: ['app/features/construction-guide/index.js'],
  vendors: ['app/features/vendors/index.js'],
  members: ['app/features/members/index.js'],
  b1f: B1F_MODULES
};

export const SHARED_MODULES = [
  'app/shared/firebase-config.js',
  'app/shared/core.js',
  'app/shared/auth-shell.js',
  'app/shared/render-router.js',
  'app/shared/projects.js',
  'app/shared/project-progress.js'
];
