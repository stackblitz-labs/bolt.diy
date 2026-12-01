import * as Tooltip from '@radix-ui/react-tooltip';
import { TAB_LABELS, TAB_ICONS } from '~/components/@settings/core/constants';
import type { TabVisibilityConfig } from '~/components/@settings/core/types';
import { classNames } from '~/utils/classNames';

interface TabTileProps {
  tab: TabVisibilityConfig;
  onClick?: () => void;
  isActive?: boolean;
  hasUpdate?: boolean;
  statusMessage?: string;
  description?: string;
  isLoading?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export const TabTile: React.FC<TabTileProps> = ({
  tab,
  onClick,
  isActive,
  hasUpdate,
  statusMessage,
  description,
  isLoading,
  className,
  children,
}: TabTileProps) => {
  const Icon = TAB_ICONS[tab.id];

  const tile = (
    <button
      type="button"
      onClick={onClick}
      disabled={isLoading}
      className={classNames(
        'relative flex min-h-[160px] w-full flex-col items-center justify-center rounded-xl border border-bolt-elements-borderColor p-4',
        'bg-bolt-elements-background-depth-2',
        'group cursor-pointer',
        'hover:bg-bolt-elements-background-depth-3',
        'transition-colors duration-100 ease-out',
        isActive && 'bg-purple-500/5 dark:bg-purple-500/10',
        isLoading && 'cursor-wait opacity-70',
        className,
      )}
    >
      <span
        className={classNames(
          'flex h-14 w-14 items-center justify-center rounded-xl',
          'bg-bolt-elements-background-depth-3 ring-1 ring-bolt-elements-borderColor',
          'group-hover:bg-purple-100 dark:group-hover:bg-gray-700/80',
          'group-hover:ring-purple-200 dark:group-hover:ring-purple-800/30',
          'transition-all duration-100 ease-out',
          isActive && 'bg-purple-500/10 dark:bg-purple-500/10 ring-purple-500/30 dark:ring-purple-500/20',
        )}
      >
        <Icon
          className={classNames(
            'h-8 w-8 text-bolt-elements-textSecondary',
            'group-hover:text-purple-500 dark:group-hover:text-purple-400/80',
            'transition-colors duration-100 ease-out',
            isActive && 'text-purple-500 dark:text-purple-400/90',
          )}
        />
      </span>

      <span
        className={classNames(
          'mb-2 mt-4 text-[15px] font-medium leading-snug text-bolt-elements-textPrimary',
          'group-hover:text-purple-600 dark:group-hover:text-purple-300/90',
          'transition-colors duration-100 ease-out',
          isActive && 'text-purple-500 dark:text-purple-400/90',
        )}
      >
        {TAB_LABELS[tab.id]}
      </span>
      {description && (
        <span
          className={classNames(
            'max-w-[85%] text-center text-[13px] leading-relaxed text-bolt-elements-textSecondary',
            'group-hover:text-purple-500 dark:group-hover:text-purple-400/70',
            'transition-colors duration-100 ease-out',
            isActive && 'text-purple-400 dark:text-purple-400/80',
          )}
        >
          {description}
        </span>
      )}

      {hasUpdate && (
        <span className="absolute top-4 right-4 h-2 w-2 animate-pulse rounded-full bg-purple-500 dark:bg-purple-400" />
      )}
      {children}
    </button>
  );

  if (!statusMessage && !hasUpdate) {
    return tile;
  }

  return (
    <Tooltip.Provider delayDuration={0}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{tile}</Tooltip.Trigger>
        {hasUpdate && (
          <Tooltip.Portal>
            <Tooltip.Content
              className="z-[102] select-none rounded-lg bg-[#18181B] px-3 py-1.5 text-sm font-medium text-white"
              side="top"
              sideOffset={5}
            >
              {statusMessage}
              <Tooltip.Arrow className="fill-[#18181B]" />
            </Tooltip.Content>
          </Tooltip.Portal>
        )}
      </Tooltip.Root>
    </Tooltip.Provider>
  );
};
