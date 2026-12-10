import { z } from '@/lib/zod';
import { normalizeUrl, siteSchema, groupIconSchema } from '@/storage/model';

export const destinationSchema = siteSchema.pick({ groupId: true, folderId: true });
export type Destination = z.infer<typeof destinationSchema>;

const nameValue = z
  .string()
  .trim()
  .min(1, 'navigation.invalidName')
  .max(80, 'navigation.invalidName');
export const nameSchema = z.object({ name: nameValue, icon: groupIconSchema.optional() });

const siteEditorDraftSchema = siteSchema.pick({ iconBackground: true }).extend({
  title: nameValue,
  url: z
    .string()
    .transform((value, context) => {
      try {
        return normalizeUrl(value);
      } catch {
        context.addIssue({ code: 'custom', message: 'navigation.invalidUrl' });
        return z.NEVER;
      }
    })
    .pipe(siteSchema.shape.url),
  iconType: z.enum(['text', 'auto', 'resource']),
  textIcon: z.string(),
  websiteResourceId: z.string().max(100),
  websiteFit: z.literal('original').optional(),
  uploadResourceId: z.string().max(100),
});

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
  .transform(
    ({ iconType, textIcon, websiteResourceId, websiteFit, uploadResourceId, ...values }) => ({
      ...values,
      icon:
        iconType === 'text'
          ? { source: 'text' as const, text: textIcon.trim() }
          : iconType === 'resource'
            ? { source: 'resource' as const, resourceId: uploadResourceId }
            : {
                source: 'auto' as const,
                ...(websiteResourceId ? { resourceId: websiteResourceId, fit: websiteFit } : {}),
              },
    }),
  );
