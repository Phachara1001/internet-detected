'use strict';

function createScreenshotStore() {
  // machineId -> { buffer, base64, width, height, activeWindow, updatedAt }
  const frames = new Map();

  function set(machineId, frame) {
    const id = Number(machineId);
    const updatedAt = frame.updatedAt || Date.now();
    const base64 = frame.base64
      ? String(frame.base64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '')
      : '';
    const buffer = frame.buffer || (base64 ? Buffer.from(base64, 'base64') : null);
    if (!buffer || buffer.length === 0) return null;

    const record = {
      buffer,
      base64: base64 || buffer.toString('base64'),
      width: Number(frame.width) || 0,
      height: Number(frame.height) || 0,
      activeWindow: String(frame.activeWindow || ''),
      updatedAt,
    };
    frames.set(id, record);
    return record;
  }

  function get(machineId) {
    return frames.get(Number(machineId)) || null;
  }

  function has(machineId) {
    return frames.has(Number(machineId));
  }

  function remove(machineId) {
    return frames.delete(Number(machineId));
  }

  return {
    set,
    get,
    has,
    delete: remove,
  };
}

module.exports = {
  createScreenshotStore,
};
