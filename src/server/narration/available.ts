// GOLDFISH_NARRATION=off is for hosts that cannot run FFmpeg or the narration worker
export const narrationAvailable = () => process.env.GOLDFISH_NARRATION?.trim().toLowerCase() !== 'off';

export const NARRATION_UNAVAILABLE = 'Narration isn’t available on this server.';
