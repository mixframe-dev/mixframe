/** What every key does: named sets that match other editors, and a person's own changes on top. */
export type KeyPreset = 'premiere' | 'fcp7' | 'fcpx' | 'avid' | 'photoshop' | 'affinity' | 'figma';
/** The keys of one kind of editor: what they can do, and named sets to choose from. */
export interface KeySet {
  groups: KeyGroups;
  presets: { id: KeyPreset; label: string }[];
  /** Which set to start with. What the others say nothing about, they take from it. */
  usual: KeyPreset;
  keys: Partial<Record<KeyPreset, KeyList>>;
}
export type KeyGroups = readonly (readonly [string, readonly (readonly [KeyId, string])[]])[];
export type KeyList = Partial<Record<KeyId, string | string[]>>;
export const KEY_PRESETS: { id: KeyPreset; label: string }[] = [
  { id: 'premiere', label: 'Premiere Pro' },
  { id: 'fcpx', label: 'Final Cut Pro X' },
  { id: 'fcp7', label: 'Final Cut Pro 7' },
  { id: 'avid', label: 'Avid Media Composer' },
];
export const MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform);
export const isMac = MAC;

/** Everything a key can do: [id, name], by group. Ids are those of actions and commands where there is one. */
export const KEY_GROUPS = [
  [
    'Tools',
    [
      ['tool.select', 'Selection'],
      ['tool.forward', 'Track select forward'],
      ['tool.backward', 'Track select backward'],
      ['tool.forward-one', 'Track select forward, one track'],
      ['tool.backward-one', 'Track select backward, one track'],
      ['tool.track', 'Select a whole track'],
      ['tool.ripple', 'Ripple trim'],
      ['tool.roll', 'Roll'],
      ['tool.rate', 'Stretch speed'],
      ['tool.razor', 'Razor'],
      ['tool.slip', 'Slip'],
      ['tool.slide', 'Slide'],
      ['tool.type', 'Type'],
      ['tool.hand', 'Hand'],
      ['tool.zoom', 'Zoom'],
    ],
  ],
  [
    'Playback',
    [
      ['video.playPause', 'Play or pause'],
      ['play.back', 'Play backwards, faster each time'],
      ['play.stop', 'Stop'],
      ['play.forward', 'Play forwards, faster each time'],
      ['step.back', 'One frame back'],
      ['step.forward', 'One frame forward'],
      ['step.back-many', 'Several frames back'],
      ['step.forward-many', 'Several frames forward'],
      ['timeline.previous-cut', 'Previous cut'],
      ['timeline.next-cut', 'Next cut'],
      ['go.start', 'Go to start'],
      ['go.end', 'Go to end'],
      ['go.in', 'Go to in'],
      ['go.out', 'Go to out'],
      ['go.clip-start', 'Go to the start of the clip'],
      ['go.clip-end', 'Go to the end of the clip'],
      ['play.in-out', 'Play in to out'],
      ['play.around', 'Play around the playhead'],
      ['play.loop', 'Loop playback'],
    ],
  ],
  [
    'Marks',
    [
      ['timeline.mark-in', 'Mark in'],
      ['timeline.mark-out', 'Mark out'],
      ['mark.clip', 'Mark clip'],
      ['mark.selection', 'Mark selection'],
      ['mark.clear-in', 'Clear in'],
      ['mark.clear-out', 'Clear out'],
      ['timeline.clear-range', 'Clear in and out'],
      ['marker.add', 'Add a marker'],
      ['marker.next', 'Next marker'],
      ['marker.previous', 'Previous marker'],
      ['marker.clear', 'Clear the marker here'],
      ['marker.clear-all', 'Clear all markers'],
    ],
  ],
  [
    'Source and record',
    [
      ['source.insert', 'Insert'],
      ['source.overwrite', 'Overwrite'],
      ['source.toggle', 'Source or record'],
      ['source.match', 'Match frame'],
      ['source.reverse-match', 'Reverse match frame'],
      ['timeline.lift', 'Lift'],
      ['timeline.extract', 'Extract'],
    ],
  ],
  [
    'Editing',
    [
      ['selection.split', 'Split at the playhead'],
      ['timeline.cut-all', 'Split all tracks'],
      ['timeline.trim-head', 'Trim start to playhead'],
      ['timeline.trim-tail', 'Trim end to playhead'],
      ['timeline.extend', 'Extend edit to playhead'],
      ['trim.back', 'Trim one frame earlier'],
      ['trim.forward', 'Trim one frame later'],
      ['trim.back-many', 'Trim several frames earlier'],
      ['trim.forward-many', 'Trim several frames later'],
      ['slip.left', 'Slip one frame left'],
      ['slip.right', 'Slip one frame right'],
      ['slip.left-many', 'Slip several frames left'],
      ['slip.right-many', 'Slip several frames right'],
      ['slide.left', 'Slide one frame left'],
      ['slide.right', 'Slide one frame right'],
      ['slide.left-many', 'Slide several frames left'],
      ['slide.right-many', 'Slide several frames right'],
      ['nudge.left', 'Move one frame earlier'],
      ['nudge.right', 'Move one frame later'],
      ['nudge.left-many', 'Move several frames earlier'],
      ['nudge.right-many', 'Move several frames later'],
      ['nudge.up', 'Move up a track'],
      ['nudge.down', 'Move down a track'],
      ['selection.delete', 'Delete'],
      ['clip.ripple-delete', 'Delete and close the gap'],
      ['transition.add', 'Add a video transition'],
      ['transition.audio', 'Add an audio transition'],
      ['clip.toggle', 'Enable or disable'],
      ['clip.speed-window', 'Speed and duration'],
      ['audio.gain-window', 'Audio gain'],
      ['audio.louder', 'Clip volume up'],
      ['audio.softer', 'Clip volume down'],
      ['clip.freeze-here', 'Freeze this frame'],
      ['selection.group', 'Group'],
      ['selection.ungroup', 'Ungroup'],
      ['selection.link', 'Link or unlink'],
      ['clip.nest', 'Nest'],
      ['selection.duplicate', 'Duplicate'],
      ['copy', 'Copy'],
      ['cut', 'Cut'],
      ['paste', 'Paste'],
      ['paste.insert', 'Paste insert'],
      ['paste.attributes', 'Paste attributes'],
      ['selection.all', 'Select all'],
      ['selection.at-playhead', 'Select the clip at the playhead'],
      ['selection.next', 'Select the next clip'],
      ['selection.previous', 'Select the previous clip'],
      ['selection.deselect', 'Deselect'],
      ['history.undo', 'Undo'],
      ['history.redo', 'Redo'],
    ],
  ],
  [
    'Picture',
    [
      ['selection.nudgeLeft', 'Move left'],
      ['selection.nudgeRight', 'Move right'],
      ['selection.nudgeUp', 'Move up'],
      ['selection.nudgeDown', 'Move down'],
      ['selection.nudgeLeftExtended', 'Move left, further'],
      ['selection.nudgeRightExtended', 'Move right, further'],
      ['selection.nudgeUpExtended', 'Move up, further'],
      ['selection.nudgeDownExtended', 'Move down, further'],
      ['selection.bringForward', 'Bring forward'],
      ['selection.sendBackward', 'Send backward'],
    ],
  ],
  [
    'View',
    [
      ['timeline.zoom.in', 'Zoom in'],
      ['timeline.zoom.out', 'Zoom out'],
      ['timeline.zoom.fit', 'Fit the timeline'],
      ['snap.toggle', 'Snapping'],
      ['keyframes.toggle', 'Show keyframes'],
      ['inspector.toggle', 'Inspector'],
      ['effects.toggle', 'Effect Controls'],
      ['mixer.toggle', 'Mixer'],
      ['panel.full', 'Selected panel at full size'],
      ['preview', 'Watch full screen'],
      ['overlay.safe', 'Safe margins'],
      ['overlay.cross', 'Crosshair'],
      ['overlay.thirds', 'Rule of thirds'],
      ['overlay.grid', 'Grid'],
      ['overlay.rulers', 'Rulers'],
      ['overlay.guides', 'Guides'],
      ['rows.viewers', 'Fold or show the viewers'],
      ['rows.timeline', 'Fold or show the timeline'],
      ['rows.mixer', 'Fold or show the mixer'],
      ['scopes.toggle', 'Scopes'],
      ['palette.toggle', 'Find a command'],
      ['keys.open', 'Keyboard shortcuts'],
      ['media.import', 'Import media'],
      ['export.open', 'Export'],
      ['saveScene', 'Save'],
    ],
  ],
] as const;
type VideoKeyId = (typeof KEY_GROUPS)[number][1][number][0];
export type KeyId =
  | VideoKeyId
  | 'tool.crop'
  | 'tool.box'
  | 'tool.oval'
  | 'tool.lasso'
  | 'tool.wand'
  | 'tool.brush'
  | 'tool.eraser'
  | 'tool.heal'
  | 'tool.clone'
  | 'tool.dodge'
  | 'tool.burn'
  | 'brush.smaller'
  | 'brush.larger'
  | 'brush.swap'
  | 'area.invert'
  | 'area.fill'
  | 'image.open'
  | 'image.rotate'
  | 'zoom.in'
  | 'zoom.out'
  | 'zoom.toFit'
  | 'zoom.actual'
  | 'layers.toggle'
  | 'library.toggle'
  | 'layer.toggle'
  | 'layer.lock'
  | 'selection.bringToFront'
  | 'selection.sendToBack';
export const KEY_IDS = KEY_GROUPS.flatMap(([, l]) => l.map(([id]) => id)) as KeyId[];

/** `Mod` is ⌘ on a Mac and Ctrl elsewhere. `Ctrl` is the Mac's Control key, which becomes Alt elsewhere. `R R` is a double press. */
const PREMIERE: Record<VideoKeyId, string | string[]> = {
  'tool.select': 'V',
  'tool.forward': 'A',
  'tool.backward': 'Shift+A',
  'tool.forward-one': [],
  'tool.backward-one': [],
  'tool.track': [],
  'tool.type': 'T',
  'tool.hand': 'H',
  'tool.zoom': 'Z',
  'tool.ripple': 'B',
  'tool.roll': 'N',
  'tool.rate': 'R',
  'tool.razor': 'C',
  'tool.slip': 'Y',
  'tool.slide': 'U',
  'video.playPause': 'Space',
  'play.back': 'J',
  'play.stop': 'K',
  'play.forward': 'L',
  'step.back': 'ArrowLeft',
  'step.forward': 'ArrowRight',
  'step.back-many': 'Shift+ArrowLeft',
  'step.forward-many': 'Shift+ArrowRight',
  'timeline.previous-cut': ['ArrowUp', 'Shift+ArrowUp'],
  'timeline.next-cut': ['ArrowDown', 'Shift+ArrowDown'],
  'go.start': 'Home',
  'go.end': 'End',
  'go.in': 'Shift+I',
  'go.out': 'Shift+O',
  'play.loop': [],
  'go.clip-start': 'Shift+Home',
  'go.clip-end': 'Shift+End',
  'play.in-out': 'Alt+K | Ctrl+Shift+Space',
  'play.around': 'Shift+K',
  'timeline.mark-in': 'I',
  'timeline.mark-out': 'O',
  'mark.clip': 'X',
  'mark.selection': '/',
  'mark.clear-in': 'Alt+I | Ctrl+Shift+I',
  'mark.clear-out': 'Alt+O | Ctrl+Shift+O',
  'timeline.clear-range': 'Alt+X | Ctrl+Shift+X',
  'marker.add': 'M',
  'marker.next': 'Shift+M',
  'marker.previous': 'Shift+Mod+M',
  'marker.clear': 'Alt+M | Ctrl+Alt+M',
  'marker.clear-all': 'Alt+Mod+M | Ctrl+Alt+Shift+M',
  'source.insert': ',',
  'source.overwrite': '.',
  'source.toggle': ['Shift+2', 'Shift+4'],
  'source.match': 'F',
  'source.reverse-match': 'Shift+R',
  'timeline.lift': ';',
  'timeline.extract': "'",
  'selection.split': 'Mod+K',
  'timeline.cut-all': 'Shift+Mod+K',
  'timeline.trim-head': 'Q',
  'timeline.trim-tail': 'W',
  'timeline.extend': 'E',
  'nudge.left': 'Cmd+ArrowLeft | Alt+ArrowLeft',
  'nudge.right': 'Cmd+ArrowRight | Alt+ArrowRight',
  'nudge.left-many': 'Shift+Cmd+ArrowLeft | Alt+Shift+ArrowLeft',
  'nudge.right-many': 'Shift+Cmd+ArrowRight | Alt+Shift+ArrowRight',
  'nudge.up': 'Alt+ArrowUp',
  'nudge.down': 'Alt+ArrowDown',
  'trim.back': 'Alt+ArrowLeft | Ctrl+ArrowLeft',
  'trim.forward': 'Alt+ArrowRight | Ctrl+ArrowRight',
  'trim.back-many': 'Alt+Shift+ArrowLeft | Ctrl+Shift+ArrowLeft',
  'trim.forward-many': 'Alt+Shift+ArrowRight | Ctrl+Shift+ArrowRight',
  'slip.left': 'Alt+Mod+ArrowLeft',
  'slip.right': 'Alt+Mod+ArrowRight',
  'slip.left-many': 'Alt+Shift+Mod+ArrowLeft',
  'slip.right-many': 'Alt+Shift+Mod+ArrowRight',
  'slide.left': 'Alt+,',
  'slide.right': 'Alt+.',
  'slide.left-many': 'Alt+Shift+,',
  'slide.right-many': 'Alt+Shift+.',
  'selection.delete': ['Backspace', 'Delete'],
  'clip.ripple-delete': ['Alt+Backspace', 'Alt+Delete', 'Shift+Backspace', 'Shift+Delete'],
  'transition.add': 'Mod+D',
  'transition.audio': 'Shift+Mod+D',
  'clip.toggle': 'Shift+E | Shift+E',
  'clip.speed-window': 'Mod+R',
  'audio.gain-window': 'G',
  'audio.louder': ']',
  'audio.softer': '[',
  'clip.freeze-here': [],
  'selection.group': 'Mod+G',
  'selection.ungroup': 'Shift+Mod+G',
  'selection.link': 'Mod+L',
  'clip.nest': [],
  'selection.duplicate': 'Shift+Mod+/',
  copy: 'Mod+C',
  cut: 'Mod+X',
  paste: 'Mod+V',
  'paste.insert': 'Shift+Mod+V',
  'paste.attributes': 'Alt+Mod+V',
  'selection.all': 'Mod+A',
  'selection.at-playhead': 'D',
  'selection.next': 'Mod+ArrowDown',
  'selection.previous': 'Mod+ArrowUp',
  'selection.deselect': ['Shift+Mod+A', 'Escape'],
  'history.undo': 'Mod+Z',
  'history.redo': ['Shift+Mod+Z', 'Mod+Y'],
  'selection.nudgeLeft': [],
  'selection.nudgeRight': [],
  'selection.nudgeUp': [],
  'selection.nudgeDown': [],
  'selection.nudgeLeftExtended': [],
  'selection.nudgeRightExtended': [],
  'selection.nudgeUpExtended': [],
  'selection.nudgeDownExtended': [],
  'selection.bringForward': 'Mod+]',
  'selection.sendBackward': 'Mod+[',
  'timeline.zoom.in': '=',
  'timeline.zoom.out': '-',
  'timeline.zoom.fit': '\\',
  'snap.toggle': 'S',
  'keyframes.toggle': 'Alt+Shift+K',
  'inspector.toggle': 'Shift+7',
  'effects.toggle': 'Shift+5',
  'mixer.toggle': 'Shift+6',
  'panel.full': ['`', 'Shift+`'],
  preview: 'Ctrl+`',
  'overlay.safe': [],
  'overlay.cross': [],
  'overlay.thirds': [],
  'overlay.grid': [],
  'overlay.rulers': [],
  'overlay.guides': [],
  'rows.viewers': [],
  'rows.timeline': [],
  'rows.mixer': [],
  'scopes.toggle': [],
  'palette.toggle': 'Shift+Mod+P',
  'keys.open': 'Alt+Mod+K',
  'media.import': 'Mod+I',
  'export.open': 'Mod+M',
  saveScene: 'Mod+S',
};
const FCP7: KeyList = {
  'tool.select': 'A',
  'tool.forward-one': 'T',
  'tool.backward-one': 'T T',
  'tool.track': 'T T T',
  'tool.forward': 'T T T T',
  'tool.backward': 'T T T T T',
  'tool.type': [],
  'tool.roll': 'R',
  'tool.ripple': 'R R',
  'tool.slip': 'S',
  'tool.slide': 'S S',
  'tool.rate': 'S S S',
  'tool.razor': 'B',
  'step.back-many': 'Shift+ArrowLeft',
  'step.forward-many': 'Shift+ArrowRight',
  'play.loop': 'Ctrl+L',
  'play.in-out': 'Shift+\\',
  'play.around': '\\',
  'timeline.previous-cut': 'ArrowUp',
  'timeline.next-cut': 'ArrowDown',
  'mark.selection': 'Shift+A',
  'mark.clear-in': 'Alt+I',
  'mark.clear-out': 'Alt+O',
  'timeline.clear-range': 'Alt+X',
  'marker.next': 'Shift+ArrowDown',
  'marker.previous': 'Shift+ArrowUp',
  'source.insert': 'F9',
  'source.overwrite': 'F10',
  'source.toggle': 'Q',
  'timeline.lift': [],
  'timeline.extract': [],
  'selection.split': 'Ctrl+V',
  'timeline.cut-all': 'Ctrl+Shift+V',
  'timeline.trim-head': [],
  'timeline.trim-tail': [],
  'timeline.extend': 'E',
  'nudge.left': ',',
  'nudge.right': '.',
  'nudge.left-many': 'Shift+,',
  'nudge.right-many': 'Shift+.',
  'trim.back': '[',
  'trim.forward': ']',
  'trim.back-many': 'Shift+[',
  'trim.forward-many': 'Shift+]',
  'slide.left': [],
  'slide.right': [],
  'slide.left-many': [],
  'slide.right-many': [],
  'clip.toggle': 'Ctrl+B',
  'clip.speed-window': 'Mod+J',
  'audio.gain-window': 'Alt+Mod+L',
  'audio.louder': 'Ctrl+= | Ctrl+Alt+=',
  'audio.softer': 'Ctrl+- | Ctrl+Alt+-',
  'paste.insert': 'Shift+V',
  'paste.attributes': 'Alt+V | Alt+Mod+V',
  'source.reverse-match': [],
  'selection.bringForward': [],
  'selection.sendBackward': [],
  'clip.ripple-delete': ['Shift+X', 'Shift+Backspace', 'Shift+Delete'],
  'transition.add': ['Mod+T', 'Alt+T'],
  'clip.freeze-here': 'Shift+N',
  'clip.nest': 'Alt+C',
  'selection.duplicate': 'Mod+D',
  'timeline.zoom.in': ['Alt+=', 'Mod+='],
  'timeline.zoom.out': ['Alt+-', 'Mod+-'],
  'timeline.zoom.fit': 'Shift+Z',
  'snap.toggle': 'N',
  'keyframes.toggle': 'Alt+W',
  'mixer.toggle': 'Alt+6',
  'inspector.toggle': 'Alt+1',
};
const FCPX: KeyList = {
  'tool.select': 'A',
  'tool.ripple': 'T',
  'tool.forward': [],
  'tool.backward': [],
  'tool.type': [],
  'tool.razor': 'B',
  'tool.roll': [],
  'tool.slip': [],
  'tool.slide': [],
  'tool.rate': [],
  'timeline.previous-cut': [';', 'ArrowUp'],
  'timeline.next-cut': ["'", 'ArrowDown'],
  'play.loop': 'Mod+L',
  'play.in-out': '/',
  'play.around': 'Shift+/',
  'mark.selection': [],
  'mark.clear-in': 'Alt+I',
  'mark.clear-out': 'Alt+O',
  'timeline.clear-range': 'Alt+X',
  'marker.clear': 'Ctrl+M',
  'marker.clear-all': 'Ctrl+Shift+M',
  'mark.clip': 'X',
  'marker.next': "Ctrl+'",
  'marker.previous': 'Ctrl+;',
  'source.insert': 'W',
  'source.overwrite': 'D',
  'source.match': 'Shift+F',
  'timeline.lift': [],
  'timeline.extract': [],
  'selection.split': 'Mod+B',
  'paste.attributes': 'Shift+Mod+V',
  'timeline.cut-all': 'Shift+Mod+B',
  'timeline.trim-head': 'Alt+[',
  'timeline.trim-tail': 'Alt+]',
  'timeline.extend': 'Shift+X',
  'nudge.left': ',',
  'nudge.right': '.',
  'nudge.left-many': 'Shift+,',
  'nudge.right-many': 'Shift+.',
  'nudge.up': 'Alt+ArrowUp',
  'nudge.down': 'Alt+ArrowDown',
  'trim.back': [],
  'trim.forward': [],
  'trim.back-many': [],
  'trim.forward-many': [],
  'clip.toggle': 'V',
  'clip.speed-window': 'Mod+R',
  'audio.gain-window': [],
  'audio.louder': 'Ctrl+=',
  'audio.softer': 'Ctrl+-',
  'selection.at-playhead': 'C',
  'selection.next': 'Mod+ArrowRight',
  'selection.previous': 'Mod+ArrowLeft',
  'source.reverse-match': [],
  'paste.insert': [],
  'export.open': 'Mod+E',
  'selection.bringForward': [],
  'selection.sendBackward': [],
  'selection.delete': ['Shift+Backspace', 'Shift+Delete'],
  'clip.ripple-delete': ['Backspace', 'Delete'],
  'transition.add': ['Mod+T', 'Alt+T'],
  'clip.freeze-here': 'Alt+F',
  'selection.group': 'Alt+G',
  'selection.ungroup': 'Shift+Mod+G',
  'selection.link': [],
  'selection.duplicate': 'Mod+D',
  'timeline.zoom.in': 'Mod+=',
  'timeline.zoom.out': 'Mod+-',
  'timeline.zoom.fit': 'Shift+Z',
  'snap.toggle': 'N',
  'keyframes.toggle': 'Ctrl+V',
  'inspector.toggle': 'Mod+4',
  'mixer.toggle': 'Shift+Mod+8',
  'transition.audio': [],
  'scopes.toggle': 'Mod+7',
};
const AVID: KeyList = {
  'tool.select': [],
  'tool.forward': [],
  'tool.backward': [],
  'tool.type': [],
  'tool.hand': [],
  'tool.zoom': [],
  'play.in-out': '6',
  'play.around': [],
  'mark.selection': [],
  'timeline.extend': [],
  'audio.gain-window': [],
  'audio.louder': [],
  'audio.softer': [],
  'selection.at-playhead': [],
  'clip.speed-window': [],
  'tool.ripple': [],
  'tool.roll': 'U',
  'tool.rate': [],
  'tool.razor': [],
  'tool.slip': [],
  'tool.slide': [],
  'video.playPause': ['Space', '5', 'Tab'],
  'step.back': ['ArrowLeft', '3'],
  'step.forward': ['ArrowRight', '4'],
  'step.back-many': '1',
  'step.forward-many': '2',
  'timeline.previous-cut': 'A',
  'timeline.next-cut': 'S',
  'go.in': 'Q',
  'go.out': 'W',
  'timeline.mark-in': ['I', 'E'],
  'timeline.mark-out': ['O', 'R'],
  'mark.clip': 'T',
  'mark.clear-in': 'D',
  'mark.clear-out': 'F',
  'timeline.clear-range': 'G',
  'marker.add': [],
  'marker.next': [],
  'marker.previous': [],
  'source.insert': 'V',
  'source.overwrite': 'B',
  'source.toggle': 'Escape',
  'source.match': [],
  'timeline.lift': 'Z',
  'timeline.extract': 'X',
  'timeline.trim-head': [],
  'timeline.trim-tail': [],
  'selection.deselect': 'Shift+Mod+A',
  'nudge.left': ',',
  'nudge.right': '.',
  'nudge.left-many': 'M',
  'nudge.right-many': '/',
  'transition.add': '\\',
  'selection.duplicate': 'Mod+D',
  'history.redo': 'Mod+R',
  'clip.ripple-delete': ['Shift+Backspace', 'Shift+Delete'],
  'timeline.zoom.in': 'Mod+]',
  'timeline.zoom.out': 'Mod+[',
  'timeline.zoom.fit': 'Mod+/',
  'selection.bringForward': [],
  'selection.sendBackward': [],
  'snap.toggle': [],
};
export const VIDEO_KEYS: KeySet = {
  groups: KEY_GROUPS,
  presets: KEY_PRESETS,
  usual: 'premiere',
  keys: { premiere: PREMIERE, fcp7: FCP7, fcpx: FCPX, avid: AVID },
};

/** One way to write a chord. Several presses are kept apart by spaces. */
export function normalizeKeys(keys: string, mac = MAC): string {
  return keys
    .trim()
    .split(/\s+/)
    .map((one) => {
      const parts = one
        .toLowerCase()
        .split('+')
        .map((k) => k || '+');
      const key = parts.pop()!;
      if (key === '+' && parts[parts.length - 1] === '+') {
        parts.pop();
      }
      const mods = parts.map(
        (m) =>
          (
            ({
              mod: mac ? 'meta' : 'ctrl',
              cmd: 'meta',
              command: 'meta',
              control: 'ctrl',
              option: 'alt',
            }) as Record<string, string>
          )[m] ?? m,
      );
      return [...new Set(mods)]
        .sort()
        .concat(key === ' ' ? 'space' : key)
        .join('+');
    })
    .join(' ');
}
/** `A | B` is A on a Mac and B elsewhere, for programs that differ in more than Command and Ctrl. */
const written = (keys: string, mac: boolean): string => {
  const both = keys.split(' | ');
  return both.length === 2
    ? normalizeKeys(both[mac ? 0 : 1]!, mac)
    : normalizeKeys(mac ? keys : keys.replace(/\bCtrl\+/g, 'Alt+'), mac);
};
const list = (v: string | string[] | undefined): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];
const CODES: Record<string, string> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  NumpadAdd: '=',
  NumpadSubtract: '-',
};
/** The chords an event could mean: what it typed first, then the key itself, since Shift and Option change what is typed. */
export function chordsOf(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): string[] {
  const mods = [e.altKey && 'alt', e.ctrlKey && 'ctrl', e.metaKey && 'meta', e.shiftKey && 'shift'].filter(
    Boolean,
  ) as string[];
  const key = e.key === ' ' ? 'space' : e.key.toLowerCase();
  const plain = /^Key[A-Z]$/.test(e.code)
    ? e.code.slice(3).toLowerCase()
    : /^(Digit|Numpad)\d$/.test(e.code)
      ? e.code.slice(-1)
      : CODES[e.code];
  return [...new Set([key, ...(plain && mods.length ? [plain] : [])])].map((k) => [...mods, k].join('+'));
}
/** Keys a browser keeps for itself, so a page never hears them. */
export const taken = (chord: string): boolean =>
  /^(meta|ctrl)\+(t|n|w|q)$|^(ctrl|meta)\+shift\+(n|t|w)$/.test(chord) ||
  (MAC && /^meta\+(h|m|`)$/.test(chord));
/** A chord the way menus show it. */
export function showKeys(chord: string, mac = MAC): string {
  const sign: Record<string, string> = mac
    ? { ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' }
    : { ctrl: 'Ctrl+', alt: 'Alt+', shift: 'Shift+', meta: 'Win+' };
  const names: Record<string, string> = {
    arrowleft: '←',
    arrowright: '→',
    arrowup: '↑',
    arrowdown: '↓',
    backspace: mac ? '⌫' : 'Backspace',
    delete: mac ? '⌦' : 'Del',
    space: 'Space',
    escape: 'Esc',
    enter: '↵',
    home: 'Home',
    end: 'End',
    tab: 'Tab',
  };
  return chord
    .split(' ')
    .map((one) => {
      const parts = one.split('+');
      const key = parts.pop() || '+';
      return (
        ['ctrl', 'alt', 'shift', 'meta']
          .filter((m) => parts.includes(m))
          .map((m) => sign[m])
          .join('') + (names[key] ?? key.toUpperCase())
      );
    })
    .join(' ');
}
export type OwnKeys = Partial<Record<KeyId, string[]>>;

export class Keymap {
  preset: KeyPreset;
  /** Changes to the preset. An empty list: no key. */
  own: OwnKeys = {};
  private byChord = new Map<string, KeyId>();
  private byId = new Map<KeyId, string[]>();
  constructor(
    private readonly mac = MAC,
    readonly set: KeySet = VIDEO_KEYS,
  ) {
    this.preset = set.usual;
    this.build();
  }

  private get ids(): KeyId[] {
    return this.set.groups.flatMap(([, list]) => list.map(([id]) => id));
  }

  /** What a key does, in words. */
  nameOf(id: KeyId): string {
    return this.set.groups.flatMap(([, list]) => list).find(([x]) => x === id)?.[1] ?? id;
  }

  /** Which group a command is in, for telling them apart by color. */
  groupOf(id: KeyId): number {
    return this.set.groups.findIndex(([, list]) => list.some(([x]) => x === id));
  }

  use(preset: KeyPreset, own: OwnKeys = {}): void {
    if (!(preset in this.set.keys)) {
      throw new Error(
        `There is no key set called "${preset}". There are: ${Object.keys(this.set.keys).join(', ')}`,
      );
    }
    this.preset = preset;
    this.own = { ...own };
    this.build();
  }

  /** Give a command these keys. Whatever had one of them loses it; those are returned. */
  bind(id: KeyId, keys: string[]): KeyId[] {
    if (!this.ids.includes(id)) {
      throw new Error(`There is no command "${id}" to give a key to`);
    }
    const chords = [...new Set(keys.map((k) => normalizeKeys(k, this.mac)))];
    const lost: KeyId[] = [];
    for (const [other, has] of this.byId) {
      if (other !== id && has.some((c) => chords.includes(c))) {
        this.own[other] = has.filter((c) => !chords.includes(c));
        lost.push(other);
      }
    }
    this.own[id] = chords;
    this.build();
    return lost;
  }

  /** Back to the preset, for one command or all. */
  reset(id?: KeyId): void {
    if (id === undefined) {
      this.own = {};
    } else {
      delete this.own[id];
      this.build();
      const mine = this.defaults(id);
      for (const [other, has] of Object.entries(this.own) as [KeyId, string[]][]) {
        if (has.some((c) => mine.includes(c))) {
          this.own[other] = has.filter((c) => !mine.includes(c));
        }
      }
    }
    this.build();
  }

  defaults(id: KeyId): string[] {
    const set = this.set.keys[this.preset]!;
    if (set[id] !== undefined) {
      return list(set[id]).map((k) => written(k, this.mac));
    }
    // What a set says nothing about keeps the usual key, unless the set uses that key for something else.
    const used = new Set(Object.values(set).flatMap((v) => list(v).map((k) => written(k, this.mac))));
    return list(this.set.keys[this.set.usual]![id])
      .map((k) => written(k, this.mac))
      .filter((k) => !used.has(k));
  }

  keys(id: KeyId): string[] {
    return this.byId.get(id) ?? [];
  }

  find(chord: string): KeyId | undefined {
    return this.byChord.get(chord);
  }

  /** Whether a key does something with any modifiers. */
  uses(key: string): boolean {
    for (const k of this.byChord.keys()) {
      if (!k.includes(' ') && (k === key || k.endsWith(`+${key}`))) {
        return true;
      }
    }
    return false;
  }

  /** Whether more presses could follow this one. */
  leads(chord: string): boolean {
    for (const k of this.byChord.keys()) {
      if (k.startsWith(`${chord} `)) {
        return true;
      }
    }
    return false;
  }

  changed(id: KeyId): boolean {
    const own = this.own[id];
    return own !== undefined && JSON.stringify([...own].sort()) !== JSON.stringify(this.defaults(id).sort());
  }

  private build(): void {
    this.byChord.clear();
    this.byId.clear();
    const mine = new Set(Object.values(this.own).flat());
    for (const id of this.ids) {
      const keys = this.own[id] ?? this.defaults(id).filter((k) => !mine.has(k));
      this.byId.set(id, keys);
      for (const k of keys) {
        if (!this.byChord.has(k)) {
          this.byChord.set(k, id);
        }
      }
    }
  }
}
