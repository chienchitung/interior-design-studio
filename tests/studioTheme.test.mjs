import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';

const css = postcss.parse(readFileSync(new URL('../index.css', import.meta.url), 'utf8'));

// Relative luminance for the opaque sRGB tokens used by small labels and controls.
function luminance(channels) {
  const [r, g, b] = channels.split(/\s+/).map(value => {
    const c = Number(value) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

for (const theme of ['light', 'dark']) {
  test(`${theme} theme keeps small text and primary button labels readable`, () => {
    const colors = new Map();
    css.walkRules(rule => {
      if (!rule.nodes.some(node => node.prop === 'color-scheme' && node.value === theme)) return;
      rule.walkDecls(/^--/, decl => colors.set(decl.prop.slice(2), decl.value));
    });

    function check(text, background) {
      const a = luminance(colors.get(text));
      const b = luminance(colors.get(background));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= 4.5, `${text} on ${background} has contrast ${ratio.toFixed(2)}`);
    }

    for (const background of ['canvas', 'panel', 'surface', 'control']) {
      for (const text of ['ink', 'body', 'muted', 'subtle', 'accent', 'warning']) {
        check(text, background);
      }
    }
    check('on-primary', 'primary');
    check('on-primary', 'primary-hover');
  });
}
