import { createCn } from "cn/config";

/**
 * Class merging that knows the project's font-size tokens (globals.css type scale). Without
 * this, `text-body` looks like a text colour and is dropped next to `text-muted-foreground`.
 */
export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [{ text: ["caption", "body", "lead", "title", "heading", "display"] }],
    },
  },
});
