import { MAX_NAME_LENGTH } from '@grocery/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AddBar } from '../src/ui/AddBar.js';

it('stops an item name at the longest one the API accepts', () => {
  const html = renderToStaticMarkup(createElement(AddBar, { onAdd() {} }));
  expect(html.toLowerCase()).toContain(`maxlength="${MAX_NAME_LENGTH}"`);
});
