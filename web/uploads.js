// Uploaded files reach pi as absolute paths at the end of the message, because its prompt command
// only carries text and images. The same block is split off again when the message is drawn.
const BLOCK = /(?:^|\n\n)Uploaded files:((?:\n- \/[^\n]+)+)$/;

export function joinUploads(text, paths) {
  if (!paths.length) return text;
  const block = `Uploaded files:\n${paths.map((path) => `- ${path}`).join("\n")}`;
  return text ? `${text}\n\n${block}` : block;
}

export function splitUploads(text) {
  const match = BLOCK.exec(text);
  if (!match) return { text, paths: [] };
  return { text: text.slice(0, match.index), paths: match[1].split("\n- ").slice(1) };
}
