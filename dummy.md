# Dummy Markdown Test Document

Welcome to the **Markdown Editor** test file. This document contains a mix of standard CommonMark and GitHub Flavored Markdown (GFM) elements for testing *live preview*, *syntax highlighting*, and *rendered view* behavior.

---

## 1. Text Formatting & Inline Syntax

Here is a paragraph with **bold text**, *italic text*, ***bold and italic***, ~~strikethrough~~, and `inline code`. You can also test escaped characters like \*literal asterisks\* or \`backticks\`.

Here is an [inline link](https://code.visualstudio.com/api/extension-guides/custom-editors), a [titled link](https://example.com "Example Website"), and an autolink: https://example.com.

Press <kbd>Ctrl</kbd> + <kbd>S</kbd> to save changes.

---

## 2. Headings Hierarchy

### Heading Level 3 

#### Heading Level 4

##### Heading Level 5

###### Heading Level 6

---

## 3. Blockquotes

> This is a standard blockquote. It is useful for testing left borders, muted text styling, and how syntax markers (`>`) appear when editing.
>
> > This is a nested blockquote inside the first one.

---

## 4. Lists & Task Checkboxes

### Unordered List
- First item
- Second item with **bold** text
  - Nested sub-item A
  - Nested sub-item B
    - Deeply nested item
- Third item

### Ordered List
1. Initialize the VS Code extension project
2. Register `CustomTextEditorProvider` in `package.json`
3. Build the webview editor UI
4. Sync `TextDocument` edits cleanly

### Task List
- [x] Create dummy Markdown file for testing
- [x] Verify heading and list rendering
- [ ] Implement live syntax reveal on cursor focus
- [ ] Test bidirectional undo/redo sync

---

## 5. Code Blocks

Inline snippet: `const editor = vscode.window.activeTextEditor;`

```typescript
import * as vscode from 'vscode';

export function greet(name: string): string {
  // Sample TypeScript block for syntax highlighting
  return `Hello, ${name}!`;
}
```

```json
{
  "name": "markdown-hybrid-editor",
  "version": "0.0.1",
  "engines": {
    "vscode": "^1.90.0"
  }
}
```

---

## 6. Tables

| Feature | Native Decorations | Custom Editor Webview | Priority |
| :--- | :---: | :---: | ---: |
| Headings & Font Sizes | Limited | Full Support | High |
| Interactive Checkboxes | No | Yes | High |
| Tables & Images | Difficult | Full Support | Medium |
| Cursor Syntax Reveal | Basic | Seamless | High |

---

## 7. Image Syntax

![VS Code Custom Editor Placeholder](https://via.placeholder.com/600x150.png?text=Markdown+Image+Preview+Test)

---

## 8. Edge Cases

- Long unbroken line for testing word wrap behavior inside both raw syntax view and rendered Markdown view without horizontal scrolling issues or clipped decorations.
- Empty lines and spacing checks:



- Trailing text after multiple blank lines.

---
## 9. Test case

**Where is my gta 6**
