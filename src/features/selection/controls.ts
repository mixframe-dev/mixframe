import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import type { Side } from '../../editor/api/types';
import { upload } from '../library/uploads';

export function selectionControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const B = engine.block;
  const may = (scope: string): boolean => {
    const s = B.findAllSelected();
    return s.length > 0 && s.every((id) => B.isAllowedByScope(id, scope));
  };
  const { button, run } = barKit(sdk);

  button('ly.img.duplicate.canvasMenu', () =>
    !may('lifecycle/duplicate')
      ? null
      : {
          icon: 'copy',
          tooltip: 'Duplicate',
          shortcut: sdk.shortcuts.label('selection.duplicate'),
          onClick: run('selection.duplicate'),
        },
  );
  button('ly.img.delete.canvasMenu', () =>
    !may('lifecycle/destroy')
      ? null
      : {
          icon: 'trash',
          tooltip: 'Delete',
          shortcut: sdk.shortcuts.label('selection.delete'),
          onClick: run('selection.delete'),
        },
  );
  button('ly.img.bringForward.canvasMenu', () => ({
    icon: 'forward',
    tooltip: 'Bring forward',
    onClick: run('selection.bringForward'),
  }));
  button('ly.img.sendBackward.canvasMenu', () => ({
    icon: 'backward',
    tooltip: 'Send backward',
    onClick: run('selection.sendBackward'),
  }));
  button('ly.img.group.canvasMenu', () => {
    const s = B.findAllSelected();
    return s.length > 1 && B.isGroupable(s)
      ? {
          icon: 'group',
          label: 'Combine',
          tooltip: 'One picture, to move and size together',
          onClick: run('selection.combine'),
        }
      : s.length === 1 && B.getType(s[0]!).endsWith('/group')
        ? { icon: 'group', label: 'Ungroup', onClick: run('selection.ungroup') }
        : null;
  });
  button('ly.img.replace.canvasMenu', () => {
    const s = B.findAllSelected();
    const f = s.length === 1 && B.supportsFill(s[0]!) ? B.getFill(s[0]!) : null;
    if (f === null || !/fill\/(image|video)$/.test(B.getType(f)) || !may('fill/change')) {
      return null;
    }
    return {
      icon: 'replace',
      tooltip: 'Replace',
      onClick: async () => {
        const [file] = await sdk.utils.pickFiles(
          (sdk.product.media ?? ['video', 'image'])
            .filter((kind) => kind !== 'audio')
            .map((kind) => `${kind}/*`)
            .join(),
          false,
        );
        if (!file) {
          return;
        }
        const d = await upload(
          sdk,
          file.type.startsWith('image') ? 'ly.img.image.upload' : 'ly.img.video.upload',
          file,
        );
        await engine.asset.defaultApplyAssetToBlock({ id: d.id, meta: d.meta }, s[0]!);
      },
    };
  });
  button('nle.edit.canvasMenu', () =>
    ui.model.phone ||
    !ui.hasFeature('inspector') ||
    ui.getGlobalStateValue<Side>('nle.side', null) === 'design'
      ? null
      : {
          icon: 'pencil',
          label: 'Edit',
          tooltip: 'Open its settings',
          onClick: () => ui.setGlobalStateValue('nle.side', 'design'),
        },
  );
}
