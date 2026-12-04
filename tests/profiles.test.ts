import { describe, expect, it } from 'vitest';
import { cleanProfiles, platformOf, profileName, readProfiles } from '@/server/profiles';

describe('the writer’s profiles elsewhere', () => {
  it('knows the platform from the address, a subdomain too', () => {
    expect(platformOf('https://www.instagram.com/amrita')).toBe('instagram');
    expect(platformOf('https://amrita.substack.com/')).toBe('substack');
    expect(platformOf('https://twitter.com/amrita')).toBe('x');
    expect(platformOf('https://amritapanda.in/')).toBe('website');
  });

  it('keeps rows of platform and address, leaves out empty ones, and names them', () => {
    const done = cleanProfiles([
      { platform: 'goodreads', url: ' https://www.goodreads.com/author/1 ' },
      { platform: 'other', label: '  Pratilipi ', url: 'https://pratilipi.com/amrita' },
      { platform: 'nonsense', url: 'https://github.com/amrita' },
      { platform: 'website', url: '' },
    ]);
    expect(done).toEqual({ profiles: [
      { platform: 'goodreads', label: '', url: 'https://www.goodreads.com/author/1' },
      { platform: 'other', label: 'Pratilipi', url: 'https://pratilipi.com/amrita' },
      { platform: 'github', label: '', url: 'https://github.com/amrita' },
    ] });
    if ('profiles' in done) expect(done.profiles.map(profileName)).toEqual(['Goodreads', 'Pratilipi', 'GitHub']);
  });

  it('says which row is wrong', () => {
    expect(cleanProfiles([{ url: 'https://x.com/a' }, { url: 'x.com/a' }])).toEqual({ error: '“x.com/a” is not a full address. A profile starts with https://', index: 1 });
    expect(cleanProfiles([{ platform: 'other', url: 'https://a.example/' }])).toEqual({ error: 'Name the site this profile is on.', index: 0 });
    expect(cleanProfiles(Array(11).fill({ url: 'https://a.example/' }))).toMatchObject({ index: 10 });
  });

  it('reads the bare addresses kept before profiles had platforms', () => {
    expect(readProfiles(JSON.stringify(['https://www.instagram.com/amrita']))).toEqual([{ platform: 'instagram', label: '', url: 'https://www.instagram.com/amrita' }]);
    expect(readProfiles('not json')).toEqual([]);
    expect(readProfiles(undefined)).toEqual([]);
  });
});
