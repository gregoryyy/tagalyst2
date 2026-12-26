#!/usr/bin/env node
/** Copies the libraries of the library page next to it: an extension may not load code from elsewhere. */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const target = path.join(root, 'options/vendor');
const from = (name, ...file) => path.join(root, 'node_modules', name, ...file);

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(path.join(target, 'fonts'), { recursive: true });
const copies = [
    [from('markdown-it', 'dist/markdown-it.min.js'), 'markdown-it.min.js'],
    [from('katex', 'dist/katex.min.js'), 'katex.min.js'],
    [from('katex', 'dist/katex.min.css'), 'katex.min.css'],
    [from('mermaid', 'dist/mermaid.min.js'), 'mermaid.min.js'],
    ...['markdown-it', 'katex', 'mermaid'].map(name => [from(name, 'LICENSE'), `${name}.LICENSE.txt`]),
    // The style sheet names other formats too, for browsers that need them.
    ...fs.readdirSync(from('katex', 'dist/fonts')).filter(file => file.endsWith('.woff2'))
        .map(file => [from('katex', 'dist/fonts', file), `fonts/${file}`]),
];
copies.forEach(([source, name]) => fs.copyFileSync(source, path.join(target, name)));
