import type { MetadataRoute } from 'next';
import { getAllTopics, topicHref } from '@/lib/content';

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ['/', '/learn', ...getAllTopics().map(topicHref)];
  return paths.map(path => ({ url: new URL(path, 'https://sysdesign-atlas.vercel.app').href }));
}
