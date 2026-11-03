import { formatViewers } from "../client/format";
import type { Channel } from "../shared/types";
import type { ControlId, ControlItem } from "./controls";

/** What a channel card needs; both `Channel` and `LiveChannel` fit. */
export type CardData = Pick<Channel, "slug" | "username" | "avatarUrl" | "stream"> & { thumbnailUrl?: string | null };

export const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const cssUrl = (url: string): string => `url("${url.replace(/"/g, "%22")}")`;

export const describe = (stream: CardData["stream"]): string =>
  stream ? [formatViewers(stream.viewers), stream.category].filter(Boolean).join(" · ") : "Offline";

/** A focusable channel card. `data-key` identifies it across re-renders (section + slug). */
export const card = (data: CardData, section: string): HTMLButtonElement => {
  const root = el("button", `card focusable${data.stream ? "" : " offline"}`);
  root.dataset.slug = data.slug;
  root.dataset.key = `${section}:${data.slug}`;

  const thumb = el("div", "thumb");
  const image = (data.stream && data.thumbnailUrl) || data.avatarUrl;
  if (image) thumb.style.backgroundImage = cssUrl(image);
  if (data.stream) thumb.appendChild(el("span", "badge", "LIVE"));

  const avatar = el("img", "avatar");
  avatar.src = data.avatarUrl ?? "";
  avatar.alt = "";
  const text = el("div", "card-text");
  text.append(el("strong", "", data.username), el("span", "title", data.stream?.title ?? ""), el("span", "", describe(data.stream)));
  const body = el("div", "card-body");
  body.append(avatar, text);

  root.append(thumb, body);
  return root;
};

export const renderRow = (container: HTMLElement, items: readonly CardData[], section: string): void => {
  container.textContent = ""; // not replaceChildren(): Tizen ≤ 6.5 ships Chromium < 86
  container.append(...items.map((item) => card(item, section)));
};

export const setBackdrop = (node: HTMLElement, image: string | null): void => {
  node.style.backgroundImage = image ? `linear-gradient(#000b, #000b), ${cssUrl(image)}` : "";
};

/** The watch overlay's control row; `data-control` lets pointer remotes click them. */
export const renderControls = (container: HTMLElement, items: readonly ControlItem[], focused: ControlId): void => {
  container.textContent = "";
  container.append(
    ...items.map((item) => {
      const node = el("div", `control${item.id === focused ? " focused" : ""}`, item.label);
      node.dataset.control = item.id;
      return node;
    }),
  );
};
