const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");

export const installClipboard = (
  writeText: (text: string) => Promise<void> = () => Promise.resolve(),
) => {
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
};

export const recordingClipboard = () => {
  const written: Array<string> = [];
  installClipboard(async (text) => {
    written.push(text);
  });
  return written;
};

export const restoreClipboard = () => {
  if (original === undefined) {
    Reflect.deleteProperty(globalThis.navigator, "clipboard");
  } else {
    Object.defineProperty(globalThis.navigator, "clipboard", original);
  }
};
