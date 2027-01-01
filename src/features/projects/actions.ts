import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function projectsActions(sdk: Mixframe): void {
  const { engine } = sdk;
  const B = engine.block;
  const on = sdk.config.callbacks ?? {};
  const { a } = actionKit(sdk);

  a('saveScene', async () => {
    if (sdk.project.store && !on.onSave) {
      await sdk.project.save(true);
      return;
    }
    const s = await engine.scene.saveToString();
    if (on.onSave) {
      await on.onSave(s);
    } else {
      await sdk.utils.downloadFile(s, 'application/json', 'project.json');
    }
  });
  if (sdk.config.suite) {
    a('suite.home', () => sdk.config.suite!.leave());
  }
  a('shareScene', async () => on.onShare?.(await engine.scene.saveToString()));
  a('importScene', async () => {
    if (sdk.home.active && !on.onLoad) {
      await sdk.home.read();
      return;
    }
    await engine.scene.load(
      on.onLoad
        ? await on.onLoad()
        : await sdk.utils.loadFile({ accept: '.json,application/json', returnType: 'text' }),
    );
  });
  a('exportScene', async () =>
    sdk.utils.downloadFile(await engine.scene.saveToArchive(), 'application/json', 'project-with-media.json'),
  );
  a('scene.create', () => {
    const p = engine.scene.getCurrentPage();
    const size =
      p === null ? { width: 1920, height: 1080 } : { width: B.getWidth(p), height: B.getHeight(p) };
    engine.scene.create('Free', { styled: true, page: { size } });
    engine.store.clearHistory();
  });
}
