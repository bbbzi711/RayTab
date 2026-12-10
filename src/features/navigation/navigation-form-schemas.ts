import type { UseFormReturn } from 'react-hook-form';
import { z } from '@/lib/zod';
import {
  type SiteIconConfig,
  type Group,
  type Folder,
  normalizeUrl,
  siteSchema,
  groupIconSchema,
} from '@/storage/model';

export const destinationSchema = siteSchema.pick({ groupId: true, folderId: true });
export type Destination = z.infer<typeof destinationSchema>;

export function destinationOptions(groups: Group[], folders: Folder[]) {
  return groups.map((group) => {
    const option = (folder?: Folder) => {
      const destination = { groupId: group.id, folderId: folder?.id ?? null };
      return { name: folder?.name ?? group.name, destination, value: JSON.stringify(destination) };
    };
    return {
      group,
      root: option(),
      children: folders
        .filter((folder) => folder.groupId === group.id)
        .sort((a, b) => a.order - b.order)
        .map((folder) => option(folder)),
    };
  });
}

const nameValue = z
  .string()
  .trim()
  .min(1, 'navigation.invalidName')
  .max(80, 'navigation.invalidName');
export const nameSchema = z.object({ name: nameValue, icon: groupIconSchema.optional() });

export const siteUrlSchema = (message: string) =>
  z
    .string()
    .transform((value, context) => {
      try {
        return normalizeUrl(value);
      } catch {
        context.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
    })
    .pipe(siteSchema.shape.url);

const siteEditorDraftSchema = siteSchema.pick({ iconBackground: true }).extend({
  title: nameValue,
  url: siteUrlSchema('navigation.invalidUrl'),
  iconType: z.enum(['text', 'auto', 'resource']),
  textIcon: z.string(),
  websiteResourceId: z.string().max(100),
  websiteFit: z.literal('original').optional(),
  uploadResourceId: z.string().max(100),
});

export type SiteForm = z.input<typeof siteEditorDraftSchema>;
export function draftIcon(values: SiteForm): SiteIconConfig {
  if (values.iconType === 'text') return { source: 'text', text: values.textIcon.trim() };
  if (values.iconType === 'resource')
    return { source: 'resource', resourceId: values.uploadResourceId };
  if (values.websiteResourceId)
    return { source: 'auto', resourceId: values.websiteResourceId, fit: values.websiteFit };
  return { source: 'auto' };
}

export const siteEditorSchema = siteEditorDraftSchema
  .superRefine((values, context) => {
    if (values.iconType === 'text') {
      const length = Array.from(values.textIcon.trim()).length;
      if (length < 1 || length > 4)
        context.addIssue({
          code: 'custom',
          path: ['textIcon'],
          message: 'navigation.invalidIconText',
        });
    }
    if (values.iconType === 'resource' && !values.uploadResourceId)
      context.addIssue({
        code: 'custom',
        path: ['uploadResourceId'],
        message: 'navigation.uploadRequired',
      });
  })
  .transform((values) => ({
    title: values.title,
    url: values.url,
    iconBackground: values.iconBackground,
    icon: draftIcon(values),
  }));

export type SavedSiteForm = z.output<typeof siteEditorSchema>;
export type SiteEditorForm = UseFormReturn<SiteForm, unknown, SavedSiteForm>;
