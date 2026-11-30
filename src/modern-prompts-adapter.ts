import * as Pi from '@earendil-works/pi-coding-agent';
import * as Tui from '@earendil-works/pi-tui';
import { chainNativeMethod } from './native-method-chain.ts';

const { UserMessageComponent } = Pi;
const { Markdown } = Tui;

export function invalidateModernPrompt(component: any) {
  for (const child of Array.isArray(component?.children) ? component.children : []) if (typeof Markdown === "function" && child instanceof Markdown && typeof child.invalidate === "function") child.invalidate();
}

/** The transformer is public. This isolated Pi 1.3.0 seam supplies per-card
 * identity, cache invalidation, and mouse expansion, which the public hook lacks. */
export function installModernPromptAdapter(hooks: {
  render(component: any, markdown: string, original: () => string[]): string[];
  mouse(component: any, event: any): any;
  fallback?(component: any): void;
}): (() => void) | undefined {
  const proto = UserMessageComponent?.prototype as any;
  if (typeof Markdown !== "function" || !proto || typeof proto.render !== "function" || typeof proto.rebuild !== "function") return;
  const owner = Symbol.for("compact-renderer:prompt-adapter:v1");
  proto[owner]?.();
  let disposed = false;
  const compatible = (c: any) => typeof c.text === "string" && Array.isArray(c.children) && c.children.length === 1 && c.children[0] instanceof Markdown && typeof c.children[0].invalidate === "function";
  const detachRender = chainNativeMethod(proto, "render", function(this: any, render, width: number) {
    if (!disposed && compatible(this)) return hooks.render(this, this.text, () => render.call(this, width));
    // A previously collapsed instance can become incompatible after a host update.
    // Clear only known native Markdown caches, then let the transformer return raw.
    invalidateModernPrompt(this);
    hooks.fallback?.(this);
    return render.call(this, width);
  });
  const detachMouse = chainNativeMethod(proto, "handleMouse", function(this: any, mouse, event: any) { const handled = !disposed && compatible(this) && hooks.mouse(this, event); return handled || mouse?.call(this, event); });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    detachMouse(); detachRender();
    if (proto[owner] === dispose) delete proto[owner];
  };
  proto[owner] = dispose;
  return dispose;
}
