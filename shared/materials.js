// Turns a game's content.json into a material for the database (teacher_import_material).
// Questions keep the file order; the database gives them the permanent numbers 1, 2, 3 …
// and keeps the old Hero Flight numbers (L1-3) in legacy_qid.
export function contentToMaterial(content, title, status = 'published') {
  const sections = content.levels.map(({ items, ...s }) => ({ key: s.id, ...s }));
  const items = [];
  content.levels.forEach(L => L.items.forEach((data, k) => items.push({ section: L.id, position: k + 1, legacy_qid: `${L.id}-${k + 1}`, data })));
  return { title, status, sections, items };
}
