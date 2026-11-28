import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  COMPONENT_REGISTRY,
  COMPONENT_TYPES,
  THEME_NAMES,
  validateContent,
  type VideoContent,
} from '@video-editor/schema';
import {
  EDITOR_DIRECTION,
  EditorApp,
  KASHIDA_CHAR,
  PropertiesPanel,
  THEME_PALETTES,
  createDefaultItem,
  insertKashida,
} from './index.js';
import type { JsonPatchOp } from './api/syncClient.js';

afterEach(() => {
  cleanup();
});

function makeFixtureContent(): VideoContent {
  return {
    version: 1,
    meta: {
      title: 'حلقة اختبار المحرر',
      theme: 'sham-riyada',
      fps: 30,
      duration: 20,
      aspectRatio: '9:16',
    },
    brand: {
      cardTitle: 'مدارس شام الريادة',
      cardSubtitle: 'القسم العلمي',
    },
    media: {
      speaker: { src: 'media/speaker.mp4', audio: true, label: 'المتحدث' },
      docImg: { src: 'media/doc.png', label: 'صورة وثيقة' },
    },
    scenes: [
      {
        id: 'sc_0',
        layout: 'card',
        from: 0,
        to: 20,
        transitionIn: 'cut',
        items: [
          {
            id: 'sc_0_it_0',
            type: 'hookPill',
            at: 1.5,
            text: 'أهلا بكم',
            color: 'danger',
            variant: 'pill',
          },
          {
            id: 'sc_0_it_1',
            type: 'pictureCard',
            at: 4.0,
            image: 'docImg',
          },
        ],
      },
    ],
  };
}

describe('@video-editor/editor — Phase 2 Step 4 (RTL Shell & Schema Properties Panel)', () => {
  it('uses Arabic RTL direction and renders all four editor regions', () => {
    expect(EDITOR_DIRECTION).toBe('rtl');
    const { container } = render(
      <EditorApp initialClip="sample" initialContent={makeFixtureContent()} offline />,
    );

    const shell = container.querySelector('.ed-shell');
    expect(shell?.getAttribute('dir')).toBe('rtl');
    expect(shell?.getAttribute('lang')).toBe('ar');

    expect(screen.getByLabelText('مكتبة العناصر والانتقالات والوسائط')).toBeTruthy();
    expect(screen.getByLabelText('المسرح والمعاينة')).toBeTruthy();
    expect(screen.getByLabelText('لوحة الخصائص')).toBeTruthy();
    expect(screen.getByLabelText('الخط الزمني')).toBeTruthy();
  });

  it('generates schema-valid default items and renders properties for ALL 22 components in BOTH themes', () => {
    expect(COMPONENT_TYPES.length).toBe(22);

    for (const theme of THEME_NAMES) {
      for (const type of COMPONENT_TYPES) {
        const item = createDefaultItem(type, 2.0, `test_${type}`, 'docImg');
        const doc: VideoContent = {
          version: 1,
          meta: { title: 'اختبار', theme, duration: 20, aspectRatio: '9:16' },
          media: { docImg: { src: 'media/doc.png' } },
          scenes: [{ id: 'sc_0', layout: 'card', from: 0, to: 20, items: [item] }],
        };

        const validation = validateContent(doc);
        expect(validation.ok, `Component "${type}" failed validation in theme "${theme}"`).toBe(true);

        const onPatch = vi.fn();
        const { unmount } = render(
          <PropertiesPanel
            content={doc}
            selection={{ kind: 'item', sceneIdx: 0, itemIdx: 0 }}
            theme={theme}
            playheadTime={2.0}
            onPatch={onPatch}
            onDeleteItem={vi.fn()}
          />,
        );

        const meta = COMPONENT_REGISTRY[type];
        expect(screen.getByRole('heading', { name: meta.labelAr })).toBeTruthy();
        unmount();
      }
    }
  });

  it('inserts Kashida into text-kashida fields and emits JSON Patch replace', () => {
    expect(insertKashida('العلم', 3).value).toBe(`الع${KASHIDA_CHAR}لم`);

    const patches: JsonPatchOp[][] = [];
    render(
      <EditorApp
        initialClip="sample"
        initialContent={makeFixtureContent()}
        offline
        onPatchDispatched={(ops) => patches.push(ops)}
      />,
    );

    // Select hookPill item from the timeline dock
    fireEvent.click(screen.getByRole('button', { name: 'شريط خطّاف' }));

    const kashidaBtn = screen.getByRole('button', { name: 'إضافة كشيدة لـ النص' });
    fireEvent.click(kashidaBtn);

    expect(patches.length).toBeGreaterThan(0);
    const lastOp = patches[patches.length - 1]![0]!;
    expect(lastOp.op).toBe('replace');
    expect(lastOp.path).toBe('/scenes/0/items/0/text');
    expect(String(lastOp.value)).toContain(KASHIDA_CHAR);
  });

  it('picks theme color tokens and switches between sham-riyada and ababil palettes', () => {
    const patches: JsonPatchOp[][] = [];
    const { container } = render(
      <EditorApp
        initialClip="sample"
        initialContent={makeFixtureContent()}
        offline
        onPatchDispatched={(ops) => patches.push(ops)}
      />,
    );

    // Select hookPill
    fireEvent.click(screen.getByRole('button', { name: 'شريط خطّاف' }));

    // Click 'accent' theme color swatch
    const accentSwatch = screen.getByRole('button', { name: 'accent' });
    fireEvent.click(accentSwatch);
    expect(patches[patches.length - 1]![0]).toEqual({
      op: 'replace',
      path: '/scenes/0/items/0/color',
      value: 'accent',
    });

    // Switch theme to ababil
    const themeSelect = screen.getByLabelText('الهوية البصرية');
    fireEvent.change(themeSelect, { target: { value: 'ababil' } });
    expect(container.querySelector('.ed-shell')?.getAttribute('data-editor-theme')).toBe('ababil');
    expect(THEME_PALETTES.ababil.colors.primary).not.toBe(THEME_PALETTES['sham-riyada'].colors.primary);
  });

  it('links item time to selected word and populates media picker from content.media', () => {
    const patches: JsonPatchOp[][] = [];
    render(
      <EditorApp
        initialClip="sample"
        initialContent={makeFixtureContent()}
        offline
        selectedWord={{ wordIndex: 7, text: 'الكهان', start: 6.45 }}
        onPatchDispatched={(ops) => patches.push(ops)}
      />,
    );

    // Select hookPill and click word-link button
    fireEvent.click(screen.getByRole('button', { name: 'شريط خطّاف' }));
    const linkBtns = screen.getAllByRole('button', { name: 'ربط: الكهان' });
    fireEvent.click(linkBtns[0]!);

    const wordLinkOps = patches[patches.length - 1]!;
    expect(wordLinkOps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '/scenes/0/items/0/at', value: 6.45 }),
        expect.objectContaining({
          path: '/scenes/0/items/0/wordRef',
          value: { wordIndex: 7, offset: 0 },
        }),
      ]),
    );

    // Select pictureCard and verify media picker contains 'docImg' and 'speaker'
    fireEvent.click(screen.getByRole('button', { name: 'بطاقة صورة' }));
    const mediaSelect = screen.getByLabelText(/الصورة/) as HTMLSelectElement;
    const optionValues = Array.from(mediaSelect.options).map((o) => o.value);
    expect(optionValues).toContain('docImg');
    expect(optionValues).toContain('speaker');
  });

  it('adds components from the library, applies transitions, and switches aspect ratio (9:16 <-> 16:9)', () => {
    const patches: JsonPatchOp[][] = [];
    render(
      <EditorApp
        initialClip="sample"
        initialContent={makeFixtureContent()}
        offline
        onPatchDispatched={(ops) => patches.push(ops)}
      />,
    );

    // Add verseBlock from Library
    fireEvent.click(screen.getByRole('button', { name: /آية قرآنية/ }));
    expect(patches[patches.length - 1]![0]?.path).toBe('/scenes/0/items/-');
    expect(screen.getByRole('heading', { name: 'آية قرآنية' })).toBeTruthy();

    // Switch to Transitions tab and apply lightLeak
    fireEvent.click(screen.getByRole('tab', { name: 'الانتقالات' }));
    fireEvent.click(screen.getByRole('button', { name: /تسرّب ضوئي/ }));
    expect(patches[patches.length - 1]![0]).toEqual({
      op: 'replace',
      path: '/scenes/0/transitionIn',
      value: 'lightLeak',
    });

    // Switch aspect ratio to 16:9 in top toolbar
    const aspectSelect = screen.getByLabelText('مقاس الشاشة');
    fireEvent.change(aspectSelect, { target: { value: '16:9' } });
    expect(patches[patches.length - 1]![0]).toEqual({
      op: 'replace',
      path: '/meta/aspectRatio',
      value: '16:9',
    });
  });
});
