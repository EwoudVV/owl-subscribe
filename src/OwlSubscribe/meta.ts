import type { PluginCategory, SettingsSchema } from '$slick';

export const id = 'OwlSubscribe';
export const pluginName = 'Owl Subscribe';
export const description =
  'Get reply notifications for your own Owl confessions once they are approved. Saves your pending confession numbers on this device.';
export const category: PluginCategory = 'hackclub';
export const defaultEnabled = false;

export const settings = {} as const satisfies SettingsSchema;
