/** 同一个列表一次只读一份；读取期间又有变化时，读完再读一次。 */
export function coalesce(load: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let again = false;
  return () => {
    again = true;
    return running ??= (async () => {
      try {
        while (again) {
          again = false;
          await load();
        }
      } finally {
        running = undefined;
      }
    })();
  };
}
