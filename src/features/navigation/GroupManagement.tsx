import { Ellipsis, Eye, EyeOff, LockKeyhole, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { groupPrivacyActions, NavigationMenuItems } from './NavigationMenu';
import type { GroupTab } from '@/storage/group-privacy';

export function GroupManagement({
  groups,
  legacyLocked,
  showHidden,
  onShowHidden,
  onPrivacyChange,
  onDeleteGroup,
  onOpenLegacy,
}: {
  groups: GroupTab[];
  legacyLocked: boolean;
  showHidden: boolean;
  onShowHidden: () => void;
  onPrivacyChange: (group: GroupTab, hidden?: boolean) => void;
  onDeleteGroup: (group: GroupTab) => void;
  onOpenLegacy: () => void;
}) {
  const { t } = useTranslation();
  const VisibilityIcon = showHidden ? EyeOff : Eye;
  return (
    <div className="grid min-w-0 divide-y divide-border">
      <ul className="min-w-0 divide-y divide-border">
        {groups.map((group) => (
          <li key={group.id} className="flex min-w-0 items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 wrap-anywhere text-sm">{group.name}</span>
            {group.hidden && (
              <EyeOff
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-label={t('navigation.hideGroup')}
              />
            )}
            {group.encrypted && (
              <LockKeyhole
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-label={t('navigation.encryptGroup')}
              />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('navigation.groupActions', { name: group.name })}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <NavigationMenuItems
                  dropdown
                  actions={[
                    ...groupPrivacyActions(group, t, onPrivacyChange),
                    {
                      id: 'delete',
                      label: t('messages.delete'),
                      icon: Trash2,
                      separator: true,
                      destructive: true,
                      run: () => onDeleteGroup(group),
                    },
                  ]}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      {(legacyLocked || groups.some((group) => group.hidden)) && (
        <Button
          type="button"
          variant="ghost"
          size="navigation"
          className="w-full justify-between px-0 text-left"
          onClick={onShowHidden}
        >
          <span className="min-w-0 wrap-anywhere">
            {t(showHidden ? 'navigation.hideHiddenGroups' : 'navigation.showHiddenGroups')}
          </span>
          <VisibilityIcon className="mx-2 size-4" aria-hidden="true" />
        </Button>
      )}
      {legacyLocked && (
        <Button
          type="button"
          variant="ghost"
          size="navigation"
          className="w-full justify-between px-0 text-left"
          onClick={onOpenLegacy}
        >
          <span className="min-w-0 wrap-anywhere">{t('navigation.unlockLegacyGroups')}</span>
          <LockKeyhole className="mx-2 size-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
