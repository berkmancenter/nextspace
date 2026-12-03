/* Shared by the wording tests. Not a test file itself (no .test suffix), so jest does not collect it. */

/** Series readers never see the word 'fold': it is the backend's word for it, not theirs. */
export function visibleStrings(root: ParentNode = document.body): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent ?? '');
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of ['aria-label', 'title', 'placeholder', 'alt', 'aria-description']) {
      const v = el.getAttribute(attr);
      if (v) out.push(v);
    }
  });
  return out;
}
export const expectNoFold = (root?: ParentNode) => expect(visibleStrings(root).filter((s) => /fold/i.test(s))).toEqual([]);
