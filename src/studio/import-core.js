/* NEO's manuscript import (.docx, .txt, .md → chapters), which on the desktop
   runs in main.js. scripts/build-studio.mjs puts that code, as it is, where
   the mark below stands; around it are the few things it asks of Node. */

window.GoldfishImport = (() => {
  const files = new Map(); // name -> the file's bytes

  // a Node Buffer, as far as the import reads one
  class Bytes extends Uint8Array {
    toString(encoding) {
      if (encoding !== 'latin1') return new TextDecoder('utf-8').decode(this);
      let s = '';
      for (let i = 0; i < this.length; i += 8192) s += String.fromCharCode.apply(null, this.subarray(i, i + 8192));
      return s;
    }
  }
  const fs = {
    readFileSync: (fp, encoding) => {
      const bytes = files.get(fp);
      if (!bytes) throw new Error('No such file: ' + fp);
      return encoding ? new TextDecoder('utf-8').decode(bytes) : bytes;
    }
  };
  const path = {
    basename: (p) => p.split('/').pop(),
    extname: (p) => {
      const name = p.split('/').pop();
      const dot = name.lastIndexOf('.');
      return dot <= 0 ? '' : name.slice(dot);
    }
  };
  const require = (name) => {
    if (name === 'jszip') return window.JSZip;
    if (name === 'util') return { TextDecoder };
    throw new Error('Not in a browser: ' + name);
  };
  const whenLocal = () => null; // (iCloud placeholders: a desktop matter)

  /*__NEO_MAIN_JS__*/

  return {
    async importFile(name, bytes) {
      files.set(name, new Bytes(bytes));
      try { return await importFile(name); } finally { files.delete(name); }
    }
  };
})();
