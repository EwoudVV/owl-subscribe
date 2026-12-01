import type { PluginCategory, SettingsSchema } from '$slick';

export const id = 'OwlSubscribe';
export const pluginName = 'Owl Subscribe';
export const description =
  'Get reply notifications for your own Owl confessions once they are approved. Saves your pending confession numbers on this device.';
export const category: PluginCategory = 'hackclub';
export const defaultEnabled = false;

export const settings = {
  autoSubscribe: {
    type: 'boolean',
    label: 'Auto-subscribe to Owl posts you create',
    description:
      "Subscribes you once a post is approved. When this is off, choose for each post in Owl's popup, or add its number yourself. Posts already on your list stay there.",
    default: true,
  },
} as const satisfies SettingsSchema;
