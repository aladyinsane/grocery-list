import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DroppedChange } from '../src/sync/storage.js';
import { DroppedNotice } from '../src/ui/DroppedNotice.js';

const render = (...dropped: DroppedChange[]) =>
  renderToStaticMarkup(createElement(DroppedNotice, { dropped, onDismiss() {} }));

describe('the dropped notice', () => {
  it('shows nothing when nothing was dropped', () => {
    expect(render()).toBe('');
  });

  it('says what was lost and what to do about it', () => {
    const html = render({ kind: 'item', name: 'Oat milk' }, { kind: 'change', name: 'Jam' });
    expect(html).toContain('“Oat milk” couldn’t be saved. Please add it again.');
    expect(html).toContain('A change to “Jam” couldn’t be saved. Please try it again.');
  });

  it('still says something when the change was not about one known item', () => {
    expect(render({ kind: 'change', name: null })).toContain('A change couldn’t be saved.');
  });

  it('cuts a very long name short', () => {
    const html = render({ kind: 'item', name: 'x'.repeat(201) });
    expect(html).toContain(`“${'x'.repeat(40)}…”`);
    expect(html).not.toContain('x'.repeat(41));
  });
});
