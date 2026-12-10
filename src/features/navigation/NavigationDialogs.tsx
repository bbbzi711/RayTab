import { useId, useRef, type Ref } from 'react';
import { Popover } from 'radix-ui';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useDialogExit,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { errorMessage } from '@/lib/errors';
import { groupIcons } from './group-icons';
import { groupIconSchema, type GroupIconName, type GroupLabel, type Folder } from '@/storage/model';
import { destinationSchema, nameSchema, type Destination } from './navigation-form-schemas';

export function DestinationSelect({
  groups,
  folders,
  value,
  onChange,
  name,
  inputRef,
  disabled,
  id,
}: {
  groups: GroupLabel[];
  folders: Folder[];
  value: Destination;
  onChange: (value: Destination) => void;
  onBlur?: () => void;
  name?: string;
  inputRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
  id?: string;
}) {
  const destinations = groups.flatMap((group) => [
    { groupId: group.id, folderId: null },
    ...folders
      .filter((folder) => folder.groupId === group.id)
      .map((folder) => ({ groupId: group.id, folderId: folder.id })),
  ]);
  return (
    <Select
      name={name}
      value={JSON.stringify(value)}
      disabled={disabled || !groups.length}
      onValueChange={(next) => {
        const selected = destinations.find((item) => JSON.stringify(item) === next);
        if (selected) onChange(selected);
      }}
    >
      <SelectTrigger id={id} ref={inputRef} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {groups.map((group) => {
          const groupFolders = folders
            .filter((folder) => folder.groupId === group.id)
            .sort((a, b) => a.order - b.order);
          return (
            <SelectGroup key={group.id}>
              {groupFolders.length > 0 && <SelectLabel>{group.name}</SelectLabel>}
              <SelectItem value={JSON.stringify({ groupId: group.id, folderId: null })}>
                {group.name}
              </SelectItem>
              {groupFolders.map((folder) => (
                <SelectItem
                  key={folder.id}
                  value={JSON.stringify({ groupId: group.id, folderId: folder.id })}
                >
                  {group.name} / {folder.name}
                </SelectItem>
              ))}
            </SelectGroup>
          );
        })}
      </SelectContent>
    </Select>
  );
}

export function InlineName({
  item,
  label,
  onSave,
  onClose,
}: {
  item: Pick<Folder, 'name' | 'updatedAt'>;
  label: string;
  onSave: (name: string, expected: number) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const original = useRef(item);
  const pending = useRef(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof nameSchema>>({
    resolver: zodResolver(nameSchema),
    defaultValues: { name: item.name },
  });
  const save = handleSubmit(async ({ name }) => {
    if (pending.current) return;
    pending.current = true;
    try {
      if (name !== original.current.name) {
        await onSave(name, original.current.updatedAt);
        toast.success(t('navigation.saved'));
      }
      onClose();
    } catch (reason) {
      setError('root', { message: errorMessage(reason) });
    } finally {
      pending.current = false;
    }
  });
  const error = errors.name?.message ? t(errors.name.message) : errors.root?.message;
  return (
    <form className="grid min-w-0 gap-1" onSubmit={save}>
      <Input
        {...register('name', { onBlur: () => void save() })}
        maxLength={80}
        autoFocus
        readOnly={isSubmitting}
        onFocus={(event) => event.currentTarget.select()}
        aria-label={label}
        aria-invalid={!!error}
        aria-describedby={error ? id : undefined}
        className="h-8 max-w-[260px] text-base font-semibold"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            if (!isSubmitting) {
              pending.current = true;
              onClose();
            }
          }
        }}
      />
      {error && (
        <p id={id} className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export interface NameDialogProps {
  title: string;
  anchor?: HTMLElement;
  initialName?: string;
  initialIcon?: GroupIconName;
  onSave: (name: string, icon?: GroupIconName) => Promise<void>;
  onClose: () => void;
}

export function NameDialog({
  title,
  anchor,
  initialName = '',
  initialIcon,
  onSave,
  onClose,
}: NameDialogProps) {
  const { t } = useTranslation();
  const dialog = useDialogExit(onClose);
  const id = useId();
  const [confirm, confirmDialog] = useConfirm();
  const { control, register, handleSubmit, setError, formState } = useForm<
    z.infer<typeof nameSchema>
  >({
    resolver: zodResolver(nameSchema),
    defaultValues: { name: initialName, icon: initialIcon },
  });
  const { isSubmitting, isDirty, errors } = formState;
  const requestClose = async () => {
    if (isSubmitting) return;
    if (
      isDirty &&
      !(await confirm({
        title: t('messages.discardUnsavedChanges'),
        description: t('messages.yourChangesWillNotBeSaved'),
        confirmText: t('messages.discardChanges'),
        cancelText: t('messages.keepEditing'),
        variant: 'destructive',
      }))
    )
      return;
    dialog.close();
  };
  const form = (
    <form
      onSubmit={handleSubmit(async ({ name, icon }) => {
        try {
          await onSave(name, icon);
          toast.success(t('navigation.saved'));
          dialog.close();
        } catch (reason) {
          setError('root', { message: errorMessage(reason) });
        }
      })}
      className={anchor ? 'grid gap-3' : 'grid gap-5'}
      noValidate
    >
      <DialogHeader>
        {anchor ? (
          <h2 id={id + '-heading'} className="text-base font-semibold">
            {title}
          </h2>
        ) : (
          <DialogTitle>{title}</DialogTitle>
        )}
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={id}>{t('messages.name')}</Label>
        <Input
          id={id}
          {...register('name')}
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? `${id}-error` : undefined}
          autoFocus
          disabled={isSubmitting}
        />
        {errors.name && (
          <p id={`${id}-error`} className="form-error text-xs text-destructive" role="alert">
            {t(errors.name.message!)}
          </p>
        )}
      </div>
      {initialIcon && (
        <Controller
          control={control}
          name="icon"
          render={({ field }) => (
            <fieldset disabled={isSubmitting}>
              <legend className="mb-2 text-xs font-medium text-muted-foreground">
                {t('navigation.groupIcon')}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {groupIconSchema.options.map((value) => {
                  const Icon = groupIcons[value];
                  const label = t(`navigation.groupIcons.${value}`);
                  return (
                    <Button
                      key={value}
                      type="button"
                      size="icon-sm"
                      variant={field.value === value ? 'choice' : 'ghost'}
                      aria-pressed={field.value === value}
                      aria-label={label}
                      title={label}
                      className="rounded-lg"
                      onClick={() => field.onChange(value)}
                    >
                      <Icon aria-hidden="true" />
                    </Button>
                  );
                })}
              </div>
            </fieldset>
          )}
        />
      )}
      {errors.root && (
        <p className="form-error" role="alert">
          {errors.root.message}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => void requestClose()}
          disabled={isSubmitting}
        >
          {t('messages.cancel')}
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {t('messages.save')}
        </Button>
      </DialogFooter>
    </form>
  );
  if (anchor)
    return (
      <Popover.Root open={dialog.open} modal onOpenChange={(open) => !open && void requestClose()}>
        <Popover.Anchor virtualRef={{ current: anchor }} />
        <Popover.Portal>
          <Popover.Content
            aria-labelledby={id + '-heading'}
            side="right"
            sideOffset={8}
            collisionPadding={10}
            className="z-50 max-h-[var(--radix-popover-content-available-height)] w-[min(18rem,calc(100vw-20px))] overflow-auto rounded-2xl border border-[var(--glass-drawer-border)] bg-[var(--glass-drawer-surface)] p-4 text-foreground shadow-[var(--dialog-shadow)] backdrop-blur-2xl data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-100"
            inert={!dialog.open}
            onCloseAutoFocus={(event) => {
              dialog.afterExit();
              event.preventDefault();
              anchor.focus({ preventScroll: true });
            }}
          >
            {form}
            {confirmDialog}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  return (
    <Dialog open={dialog.open} onOpenChange={(open) => !open && void requestClose()}>
      <DialogContent
        inert={!dialog.open}
        onCloseAutoFocus={dialog.afterExit}
        closeLabel={t('messages.close')}
        showCloseButton={!isSubmitting}
        aria-describedby={undefined}
      >
        {form}
        {confirmDialog}
      </DialogContent>
    </Dialog>
  );
}

export interface MoveDialogProps {
  groups: GroupLabel[];
  folders: Folder[];
  initialGroupId: string;
  initialFolderId?: string | null;
  allowFolders?: boolean;
  excludeGroupId?: string;
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  onMove: (groupId: string, folderId: string | null) => Promise<boolean | 'cancelled'>;
  onClose: () => void;
}

export function MoveDialog({
  groups,
  folders,
  initialGroupId,
  initialFolderId = null,
  allowFolders = true,
  excludeGroupId,
  title,
  description,
  confirmLabel,
  destructive = false,
  onMove,
  onClose,
}: MoveDialogProps) {
  const { t } = useTranslation();
  const dialog = useDialogExit(onClose);
  const id = useId();
  const validGroups = groups
    .filter((group) => group.id !== excludeGroupId)
    .sort((a, b) => a.order - b.order);
  const schema = z.object({
    location: destinationSchema.refine(
      (value) =>
        validGroups.some((group) => group.id === value.groupId) &&
        (value.folderId === null ||
          (allowFolders &&
            folders.some(
              (folder) => folder.id === value.folderId && folder.groupId === value.groupId,
            ))),
      'navigation.chooseLocation',
    ),
  });
  const initialLocation = {
    groupId:
      validGroups.find((group) => group.id === initialGroupId)?.id ?? validGroups[0]?.id ?? '',
    folderId: allowFolders ? initialFolderId : null,
  };
  const { control, handleSubmit, setError, watch, formState } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      location: initialLocation,
    },
  });
  const { isSubmitting, errors } = formState;
  const location = watch('location');
  const unchanged =
    !destructive &&
    location.groupId === initialLocation.groupId &&
    location.folderId === initialLocation.folderId;
  const requestClose = () => {
    if (isSubmitting) return;
    dialog.close();
  };
  return (
    <Dialog open={dialog.open} onOpenChange={(open) => !open && void requestClose()}>
      <DialogContent
        inert={!dialog.open}
        onCloseAutoFocus={dialog.afterExit}
        closeLabel={t('messages.close')}
        showCloseButton={!isSubmitting}
        {...(!description ? { 'aria-describedby': undefined } : {})}
      >
        <form
          onSubmit={handleSubmit(async ({ location }) => {
            try {
              const moved = await onMove(location.groupId, location.folderId);
              if (moved === 'cancelled') return;
              if (moved) toast.success(t(destructive ? 'messages.deleted' : 'navigation.moved'));
              dialog.close();
            } catch (reason) {
              setError('root', { message: errorMessage(reason) });
            }
          })}
          className="grid gap-5"
          noValidate
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={id}>{t('messages.saveTo')}</Label>
            <Controller
              control={control}
              name="location"
              render={({ field }) => (
                <DestinationSelect
                  id={id}
                  groups={validGroups}
                  folders={allowFolders ? folders : []}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  inputRef={field.ref}
                  disabled={isSubmitting}
                />
              )}
            />
            {errors.location && (
              <p className="form-error text-xs text-destructive" role="alert">
                {t('navigation.chooseLocation')}
              </p>
            )}
          </div>
          {errors.root && (
            <p className="form-error" role="alert">
              {errors.root.message}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => void requestClose()}
              disabled={isSubmitting}
            >
              {t('messages.cancel')}
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              disabled={isSubmitting || !validGroups.length || unchanged}
            >
              {confirmLabel ?? t('messages.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
