export const PROJECT_TOOL_NAMES = [
  'project_read_file',
  'project_write_file',
  'project_replace_lines',
  'project_patch_file',
  'project_delete_path',
  'project_create_directory',
  'project_list_paths',
  'project_search_content',
  'project_find_related_files',
  'project_run_command',
  'project_get_process_output',
  'project_stop_process',
  'web_search',
  'web_fetch',
] as const;

export type ProjectToolName = (typeof PROJECT_TOOL_NAMES)[number];
