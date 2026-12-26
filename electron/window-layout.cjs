// @ts-check

const SECTION_NAMES = [
  'Reports',
  'Interviews',
  'Meetings Overview',
  'Upcoming Meetings',
  'People',
  'Archive',
];

const normalizeWindowLayout = (value) => {
  if (
    !value ||
    typeof value.sidebarCollapsed !== 'boolean' ||
    typeof value.sidebarWidth !== 'number' ||
    !Number.isFinite(value.sidebarWidth)
  ) {
    return null;
  }
  return {
    ...(['Document', 'Markdown', 'Split'].includes(value.editorMode)
      ? { editorMode: value.editorMode }
      : {}),
    ...(Number.isInteger(value.textSizeOffset) && value.textSizeOffset
      ? { textSizeOffset: Math.max(-5, Math.min(20, value.textSizeOffset)) }
      : {}),
    sidebarCollapsed: value.sidebarCollapsed,
    sidebarWidth: Math.min(640, Math.max(220, Math.round(value.sidebarWidth))),
    sectionExpanded: Object.fromEntries(
      SECTION_NAMES.flatMap((name) =>
        typeof value.sectionExpanded?.[name] === 'boolean'
          ? [[name, value.sectionExpanded[name]]]
          : [],
      ),
    ),
  };
};

module.exports = { normalizeWindowLayout };
