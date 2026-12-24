/** One element from Playwright's accessibility snapshot, with the same names `getByRole` matches. */
export interface AriaNode {
  role: string;
  name: string;
  disabled: boolean;
  /** Text shown inside the element when it has no element children. */
  text: string;
  depth: number;
  /** Roles of the enclosing elements, outermost first. */
  within: string[];
}

const unquote = (s: string): string => {
  const t = s.trim();
  if (t.startsWith("'") && t.endsWith("'") && t.length > 1) return t.slice(1, -1).replace(/''/g, "'");
  if (t.startsWith('"') && t.endsWith('"') && t.length > 1) { try { return String(JSON.parse(t)); } catch { return t.slice(1, -1); } }
  return t;
};
const NODE = /^([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/;

/** Reads the snapshot format. It never evaluates anything: unknown lines are ignored. */
export function parseAria(snapshot: string): AriaNode[] {
  const nodes: AriaNode[] = [];
  const stack: { depth: number; role: string }[] = [];
  for (const line of snapshot.split("\n")) {
    const m = /^(\s*)- (.*)$/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 2;
    let body = m[2]!;
    if (body.startsWith("/")) continue; // Properties such as /url.
    if (body.startsWith("'")) {
      const quoted = /^('(?:[^']|'')*')(:.*)?$/.exec(body);
      if (quoted) body = unquote(quoted[1]!) + (quoted[2] ?? "");
    }
    const n = NODE.exec(body);
    if (!n) continue;
    while (stack.length && stack.at(-1)!.depth >= depth) stack.pop();
    nodes.push({
      role: n[1]!, name: (n[2] ?? "").replace(/\\(.)/g, "$1"), disabled: (n[3] ?? "").includes("[disabled]"),
      text: n[4] ? unquote(n[4]) : "", depth, within: stack.map((s) => s.role),
    });
    stack.push({ depth, role: n[1]! });
  }
  return nodes;
}
