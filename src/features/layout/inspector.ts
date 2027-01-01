import { inspectorKit } from '../../editor/inspector/inspector-kit';
import type { Mixframe } from '../../editor/sdk';
import type { OrderComponent } from '../../editor/api/types';
import { picked } from '../../editor/state/picked-cut';
import { basePicture } from '../../scene/still/commands';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

/** Where settings are in a picture's inspector: the same place whatever is selected. */
const ORDER = [
  'cutout',
  'layer',
  'text',
  'curve',
  'transform',
  'fill',
  'shape',
  'points',
  'color',
  'effects',
  'masks',
  'matte',
  'stroke',
  'shadow',
  'perspective',
  'modifiers',
  'generated',
];
/** What makes sense for the picture that fills the page. */
const WHOLE = new Set(['cutout', 'color', 'effects', 'masks', 'generated']);

export function layoutInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  /** The panel's parts for a clip, by what someone is trying to do. */
  const grouped = (id: Id): { id: string; label: string; icon: string; items: OrderComponent[] }[] => {
    const media = E.mediaOf(id) !== null || mediaFill(id);
    const home = (name: string): string =>
      (
        ({
          color: media || kind(id) === 'adjustment' ? 'color' : 'style',
          fill: 'style',
          shape: media ? 'basic' : 'style',
          stroke: media ? 'effects' : 'style',
          shadow: media ? 'effects' : 'style',
          animation: 'motion',
          letters: 'motion',
          perspective: 'motion',
          motionBlur: 'motion',
          modifiers: 'motion',
          transition: 'motion',
          effects: 'effects',
          masks: 'effects',
          matte: 'effects',
        }) as Record<string, string>
      )[name] ?? 'basic';
    /** Without time there is no motion, only how something looks. */
    const tabOf = (name: string): string => {
      const tab = home(name);
      return tab === 'motion' && engine.runtime.evaluator.still ? 'style' : tab;
    };
    const items = ui
      .getInspectorBarOrder()
      .filter((c) => ui.shows(c.id, c.key) && sdk.feature.isEnabled(c.id) && (fits.get(c.id)?.(id) ?? true));
    // Offers to change a clip with a model go last. What a model is making, or made, goes first.
    if (
      ui.level < 2 &&
      !sdk.generator.active.get(id) &&
      !sdk.generator.pending(id) &&
      !sdk.generator.provenance(id)
    ) {
      items.sort(
        (x, y) =>
          Number(x.id === 'ly.img.inspector.generated') - Number(y.id === 'ly.img.inspector.generated'),
      );
    }
    return (
      [
        ['basic', 'Basic', 'adjust'],
        ['style', 'Style', 'shapes'],
        ['color', 'Color', 'wheel'],
        ['motion', 'Motion', 'animate'],
        ['effects', 'Effects', 'effects'],
      ] as const
    )
      .map(([tab, label, icon]) => ({
        id: tab,
        label,
        icon,
        items: items.filter((c) => tabOf(c.id.replace('ly.img.inspector.', '')) === tab),
      }))
      .filter((x) => x.items.length > 0);
  };
  const { one, kind, mediaFill, fits } = inspectorKit(sdk);

  // In a picture the inspector is a short list of names. What someone opens stays open.
  ui.startsOpen = (name) =>
    engine.runtime.evaluator.still &&
    !ui.model.phone &&
    (ORDER.includes(name) || name === 'frame' || name.startsWith('fx.'))
      ? false
      : undefined;
  ui.clipTabs = () => {
    const id = one();
    return id === null ? [] : grouped(id).map(({ items: _, ...t }) => t);
  };
  ui.registerPanel('ly.img.panel.inspector', ({ builder: b }) => {
    const s = B.findAllSelected();
    const id = one();
    if (!s.length && engine.runtime.evaluator.still && !ui.model.phone) {
      b.Section('none', { children: () => b.Text('none', { content: 'Nothing selected' }) });
      return;
    }
    if (!s.length) {
      b.Component(picked(sdk) ? 'nle.inspector.cut' : 'ly.img.inspector.page');
      return;
    }
    if (id === null) {
      b.Section('many', {
        children: () => {
          b.Heading('count', { content: `${s.length} clips selected` });
          b.ButtonGroup('join', {
            children: () => {
              if (engine.runtime.evaluator.still) {
                b.Button('group', {
                  label: 'Group',
                  icon: 'group',
                  onClick: () => sdk.actions.run('selection.combine'),
                });
                return;
              }
              const grouped = s.some((x) => E.cuts.grouped(x));
              b.Button('group', {
                label: grouped ? 'Ungroup' : 'Group',
                icon: 'group',
                onClick: () => sdk.actions.run(grouped ? 'selection.ungroup' : 'selection.group'),
              });
              const linked = s.some((x) => E.cuts.linked(x).length > 1);
              b.Button('link', {
                label: linked ? 'Unlink' : 'Link',
                icon: 'link',
                onClick: () => sdk.actions.run('selection.link'),
              });
              b.Button('nest', {
                label: 'Nest',
                icon: 'layer',
                isDisabled: s.every((x) => kind(x) === 'audio'),
                onClick: () => sdk.commands.run('clip.nest'),
              });
            },
          });
          if (B.isAlignable(s)) {
            b.ButtonGroup('align', {
              inputLabel: 'Align',
              children: () => {
                for (const [to, icon] of [
                  ['Left', 'alignLeft'],
                  ['Center', 'alignCenter'],
                  ['Right', 'alignRight'],
                ] as const) {
                  b.Button(to, { icon, tooltip: to, onClick: () => B.alignHorizontally(s, to) });
                }
              },
            });
          }
        },
      });
      return;
    }
    const tabs = grouped(id);
    const draw = (l: OrderComponent[]) => (): void => {
      for (const c of l) {
        b.Component(c.key ?? c.id, { componentId: c.id, payload: c });
      }
    };
    if (engine.runtime.evaluator.still && !ui.model.phone) {
      const name = (c: OrderComponent): string => c.id.replace('ly.img.inspector.', '');
      const page = engine.scene.getCurrentPage();
      const base = page !== null && basePicture({ engine }, page) === id && B.isTransformLocked(id);
      const own = mediaFill(id) || ['adjustment', 'group'].includes(kind(id));
      draw(
        tabs
          .flatMap((x) => x.items)
          .filter((c) => (base ? WHOLE.has(name(c)) : name(c) !== 'color' || own))
          .sort((x, y) => ORDER.indexOf(name(x)) - ORDER.indexOf(name(y))),
      )();
      if (base) {
        b.Component('ly.img.inspector.page');
      }
      return;
    }
    if (ui.level === 2 && !ui.model.phone) {
      b.Section('name', {
        children: () =>
          b.TextInput('name', {
            value: B.getName(id),
            placeholder: sdk.utils.generateBlockName(id),
            setValue: (v) => B.setName(id, v),
          }),
      });
    }
    if (ui.model.phone && tabs.length) {
      draw(
        (tabs.find((x) => x.id === ui.getGlobalStateValue<string>('nle.inspector.tab', 'basic')) ?? tabs[0]!)
          .items,
      )();
      return;
    } // The dock has the tabs there.
    if (tabs.length < 2) {
      draw(tabs[0]?.items ?? [])();
      return;
    }
    const now = ui.getGlobalStateValue<string>('nle.inspector.tab', 'basic');
    b.Tabs('clip', {
      value: tabs.some((x) => x.id === now) ? now : tabs[0]!.id,
      setValue: (v) => ui.setGlobalStateValue('nle.inspector.tab', v),
      tabs: tabs.map((x) => ({ id: x.id, label: x.label, children: draw(x.items) })),
    });
  });
}
