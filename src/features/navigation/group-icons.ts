import {
  House,
  Bookmark,
  BookOpen,
  BriefcaseBusiness,
  CodeXml,
  Layers3,
  Palette,
  Play,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Group, GroupIconName } from '@/storage/model';

export const groupIcons = {
  auto: Layers3,
  work: BriefcaseBusiness,
  code: CodeXml,
  read: BookOpen,
  design: Palette,
  media: Play,
  bookmark: Bookmark,
} satisfies Record<GroupIconName, LucideIcon>;

export function iconForGroup(group: Group, firstGroup?: Group) {
  if (group.icon && group.icon !== 'auto') return groupIcons[group.icon];
  return group === firstGroup ? House : groupIcons.auto;
}
