import {
  User,
  Settings,
  Bell,
  Star,
  Database,
  Cloud,
  Laptop,
  GitBranch,
  Wrench,
  List,
  Plug,
  Blocks,
} from 'lucide-react';
import type { TabType } from './types';

// GitLab icon component
const GitLabIcon = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4">
    <path
      fill="currentColor"
      d="M22.65 14.39L12 22.13 1.35 14.39a.84.84 0 0 1-.3-.94l1.22-3.78 2.44-7.51A.42.42 0 0 1 4.82 2a.43.43 0 0 1 .58 0 .42.42 0 0 1 .11.18l2.44 7.49h8.1l2.44-7.51A.42.42 0 0 1 18.6 2a.43.43 0 0 1 .58 0 .42.42 0 0 1 .11.18l2.44 7.51L23 13.45a.84.84 0 0 1-.35.94z"
    />
  </svg>
);

// Vercel icon component
const VercelIcon = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4">
    <path fill="currentColor" d="M12 2L2 19.777h20L12 2z" />
  </svg>
);

// Netlify icon component
const NetlifyIcon = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4">
    <path
      fill="currentColor"
      d="M16.934 8.519a1.044 1.044 0 0 1 .303-.23l2.349-1.045a.983.983 0 0 1 .905 0c.264.12.49.328.651.599l.518 1.065c.17.35.17.761 0 1.11l-.518 1.065a1.119 1.119 0 0 1-.651.599l-2.35 1.045a1.013 1.013 0 0 1-.904 0l-2.35-1.045a1.119 1.119 0 0 1-.651-.599L13.718 9.02a1.2 1.2 0 0 1 0-1.11l.518-1.065a1.119 1.119 0 0 1 .651-.599l2.35-1.045a.983.983 0 0 1 .697-.061zm-6.051 5.751a1.044 1.044 0 0 1 .303-.23l2.349-1.045a.983.983 0 0 1 .905 0c.264.12.49.328.651.599l.518 1.065c.17.35.17.761 0 1.11l-.518 1.065a1.119 1.119 0 0 1-.651.599l-2.35 1.045a1.013 1.013 0 0 1-.904 0l-2.35-1.045a1.119 1.119 0 0 1-.651-.599l-.518-1.065a1.2 1.2 0 0 1 0-1.11l.518-1.065a1.119 1.119 0 0 1 .651-.599l2.35-1.045a.983.983 0 0 1 .697-.061z"
    />
  </svg>
);

// Supabase icon component
const SupabaseIcon = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4">
    <path
      fill="currentColor"
      d="M21.362 9.354H12V.396a.396.396 0 0 0-.716-.233L2.203 12.424l-.401.562a1.04 1.04 0 0 0 .836 1.659H12V21.6a.396.396 0 0 0 .716.233l9.081-12.261.401-.562a1.04 1.04 0 0 0-.836-1.656z"
    />
  </svg>
);

export const TAB_ICONS: Record<TabType, React.ComponentType<{ className?: string }>> = {
  profile: User,
  settings: Settings,
  notifications: Bell,
  features: Star,
  data: Database,
  'cloud-providers': Cloud,
  'local-providers': Laptop,
  connectors: Plug,
  github: GitBranch,
  gitlab: () => <GitLabIcon />,
  netlify: () => <NetlifyIcon />,
  vercel: () => <VercelIcon />,
  supabase: () => <SupabaseIcon />,
  'event-logs': List,
  mcp: Wrench,
  plugins: Blocks,
};

export const TAB_LABELS: Record<TabType, string> = {
  profile: 'Profile',
  settings: 'Preferences',
  notifications: 'Notifications',
  features: 'Features',
  data: 'Data management',
  'cloud-providers': 'Cloud providers',
  'local-providers': 'Local providers',
  connectors: 'Connectors',
  github: 'GitHub',
  gitlab: 'GitLab',
  netlify: 'Netlify',
  vercel: 'Vercel',
  supabase: 'Supabase',
  'event-logs': 'Event logs',
  mcp: 'MCP servers',
  plugins: 'Plugins',
};

export const TAB_DESCRIPTIONS: Record<TabType, string> = {
  profile: 'Edit your name, avatar, or bio.',
  settings: 'Change the theme, language, or time zone.',
  notifications: 'Read notifications or mark them as read.',
  features: 'Choose how Bolt uses templates and chat context.',
  data: 'Back up chats and settings or import API keys.',
  'cloud-providers': 'Choose which hosted model providers Bolt can use.',
  'local-providers': 'Connect to Ollama, LM Studio, or a compatible model server.',
  connectors: 'Connect services such as GitHub, Netlify, and Supabase.',
  github: 'Connect your account to browse GitHub repositories.',
  gitlab: 'Connect your account to browse GitLab projects.',
  netlify: 'Connect your account to deploy sites to Netlify.',
  vercel: 'Connect your account to deploy projects to Vercel.',
  supabase: 'Connect your account to access Supabase projects.',
  'event-logs': 'Filter or export logs to troubleshoot Bolt.',
  mcp: 'Add server configurations and check which tools are available.',
  plugins: 'Browse the marketplace or install a plugin from a file.',
};

export { DEFAULT_TAB_CONFIG } from './default-tab-config';
