import {
  BarChart3 as ChartBarIcon,
  Code as CodeBracketIcon,
  RefreshCw as ArrowPathIcon,
  Rocket as RocketLaunchIcon,
  Settings as CogIcon,
  Trash2 as TrashIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { fetchNetlify } from '~/lib/services/netlifyApi';

interface SiteAction {
  name: string;
  icon: LucideIcon;
  action: (siteId: string) => Promise<void>;
  requiresConfirmation?: boolean;
  variant?: 'default' | 'destructive' | 'outline';
}

interface NetlifySiteDetails {
  plan?: string;
  name: string;
  state?: string;
  build_settings?: { repo_url?: string };
}

async function readSiteDetails(token: string, siteId: string): Promise<NetlifySiteDetails> {
  const response = await fetchNetlify(token, '/sites/' + siteId);

  if (!response.ok) {
    throw new Error('Failed to get site details');
  }

  return response.json();
}

function isFreeSitePlan(plan?: string): boolean {
  return !plan || plan === 'free' || plan === 'starter';
}

export function getNetlifySiteActions(token: string, onSiteDeleted: () => void): SiteAction[] {
  return [
    {
      name: 'Clear Cache',
      icon: ArrowPathIcon,
      action: async (siteId: string) => {
        try {
          // Try to get site details first to check for build hooks
          const siteResponse = await fetchNetlify(token, `/sites/${siteId}`);

          if (!siteResponse.ok) {
            const errorText = await siteResponse.text();

            if (siteResponse.status === 404) {
              toast.error('Site not found. This may be a free account limitation.');
              return;
            }

            throw new Error(`Failed to get site details: ${errorText}`);
          }

          const siteData = (await siteResponse.json()) as NetlifySiteDetails;

          // Check if this looks like a free account (limited features)
          const isFreeAccount = isFreeSitePlan(siteData.plan);

          // If site has build hooks, try triggering a build instead
          if (siteData.build_settings && siteData.build_settings.repo_url) {
            // Try to trigger a build by making a POST to the site's build endpoint
            const buildResponse = await fetchNetlify(token, `/sites/${siteId}/builds`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                clear_cache: true,
              }),
            });

            if (buildResponse.ok) {
              toast.success('Build triggered with cache clear');
              return;
            } else if (buildResponse.status === 422) {
              // Often indicates free account limitation
              toast.warning('Build trigger failed. This feature may not be available on free accounts.');
              return;
            }
          }

          // Fallback: Try the standard cache purge endpoint
          const cacheResponse = await fetchNetlify(token, `/sites/${siteId}/purge_cache`, {
            method: 'POST',
          });

          if (!cacheResponse.ok) {
            if (cacheResponse.status === 404) {
              if (isFreeAccount) {
                toast.warning('Cache purge not available on free accounts. Try triggering a build instead.');
              } else {
                toast.error('Cache purge endpoint not found. This feature may not be available.');
              }

              return;
            }

            const errorText = await cacheResponse.text();
            throw new Error(`Cache purge failed: ${errorText}`);
          }

          toast.success('Site cache cleared successfully');
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : 'Unknown error';
          toast.error(`Failed to clear site cache: ${error}`);
        }
      },
    },
    {
      name: 'Manage Environment',
      icon: CogIcon,
      action: async (siteId: string) => {
        try {
          const siteData = await readSiteDetails(token, siteId);
          const isFreeAccount = isFreeSitePlan(siteData.plan);

          // Get environment variables
          const envResponse = await fetchNetlify(token, `/sites/${siteId}/env`);

          if (envResponse.ok) {
            const envVars = (await envResponse.json()) as unknown[];
            toast.success(`Environment variables loaded: ${envVars.length} variables`);
          } else if (envResponse.status === 404) {
            if (isFreeAccount) {
              toast.info('Environment variables management is limited on free accounts');
            } else {
              toast.info('Site has no environment variables configured');
            }
          } else {
            const errorText = await envResponse.text();
            toast.error(`Failed to load environment variables: ${errorText}`);
          }
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : 'Unknown error';
          toast.error(`Failed to load environment variables: ${error}`);
        }
      },
    },
    {
      name: 'Trigger Build',
      icon: RocketLaunchIcon,
      action: async (siteId: string) => {
        try {
          const buildResponse = await fetchNetlify(token, `/sites/${siteId}/builds`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
          });

          if (!buildResponse.ok) {
            throw new Error('Failed to trigger build');
          }

          const buildData = (await buildResponse.json()) as { id: string };
          toast.success(`Build triggered successfully! ID: ${buildData.id}`);
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : 'Unknown error';
          toast.error(`Failed to trigger build: ${error}`);
        }
      },
    },
    {
      name: 'View Functions',
      icon: CodeBracketIcon,
      action: async (siteId: string) => {
        try {
          const siteData = await readSiteDetails(token, siteId);
          const isFreeAccount = isFreeSitePlan(siteData.plan);

          const functionsResponse = await fetchNetlify(token, `/sites/${siteId}/functions`);

          if (functionsResponse.ok) {
            const functions = (await functionsResponse.json()) as unknown[];
            toast.success(`Site has ${functions.length} serverless functions`);
          } else if (functionsResponse.status === 404) {
            if (isFreeAccount) {
              toast.info('Functions may be limited or unavailable on free accounts');
            } else {
              toast.info('Site has no serverless functions');
            }
          } else {
            const errorText = await functionsResponse.text();
            toast.error(`Failed to load functions: ${errorText}`);
          }
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : 'Unknown error';
          toast.error(`Failed to load functions: ${error}`);
        }
      },
    },
    {
      name: 'Site Analytics',
      icon: ChartBarIcon,
      action: async (siteId: string) => {
        try {
          const siteData = await readSiteDetails(token, siteId);
          const isFreeAccount = isFreeSitePlan(siteData.plan);

          // Get site traffic data (if available)
          const analyticsResponse = await fetchNetlify(token, `/sites/${siteId}/traffic`);

          if (analyticsResponse.ok) {
            await analyticsResponse.json(); // Analytics data received
            toast.success('Site analytics loaded successfully');
          } else if (analyticsResponse.status === 404) {
            if (isFreeAccount) {
              toast.info('Analytics not available on free accounts. Showing basic site info instead.');
            }

            // Fallback to basic site info
            toast.info(`Site: ${siteData.name} - Status: ${siteData.state || 'Unknown'}`);
          } else {
            const errorText = await analyticsResponse.text();

            if (isFreeAccount) {
              toast.info(
                'Analytics unavailable on free accounts. Site info: ' +
                  `${siteData.name} (${siteData.state || 'Unknown'})`,
              );
            } else {
              toast.error(`Failed to load analytics: ${errorText}`);
            }
          }
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : 'Unknown error';
          toast.error(`Failed to load site analytics: ${error}`);
        }
      },
    },
    {
      name: 'Delete Site',
      icon: TrashIcon,
      action: async (siteId: string) => {
        try {
          const response = await fetchNetlify(token, `/sites/${siteId}`, {
            method: 'DELETE',
          });

          if (!response.ok) {
            throw new Error('Failed to delete site');
          }

          toast.success('Site deleted successfully');
          onSiteDeleted();
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : 'Unknown error';
          toast.error(`Failed to delete site: ${error}`);
        }
      },
      requiresConfirmation: true,
      variant: 'destructive',
    },
  ];
}
