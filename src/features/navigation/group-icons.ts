import {
  Bookmark,
  BookOpen,
  BriefcaseBusiness,
  CodeXml,
  Layers3,
  Palette,
  Play,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { GroupIconName } from '@/storage/model';

export const groupIcons = {
  auto: Layers3,
  work: BriefcaseBusiness,
  code: CodeXml,
  read: BookOpen,
  design: Palette,
  media: Play,
  bookmark: Bookmark,
} satisfies Record<GroupIconName, LucideIcon>;
