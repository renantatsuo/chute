/** `/xqc` → "xqc", `/` or `/a/b` → null. */
export const handleFromPath = (pathname: string): string | null => {
  const [handle, ...rest] = pathname.split("/").filter(Boolean);
  return handle && rest.length === 0 ? decodeURIComponent(handle).toLowerCase() : null;
};

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export const formatViewers = (n: number): string => `${compact.format(n)} watching`;
