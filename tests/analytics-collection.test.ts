import { describe, expect, it } from 'vitest';
import { clientAddress, collectionPayload } from '@/server/analytics/collection';

describe('analytics collection privacy', () => {
  it('keeps only a page path and the referring site name', () => {
    const event = collectionPayload({
      type: 'pageview', url: 'https://example.com/books/one?token=secret#part',
      referrer: 'https://www.search.example/results?q=secret', title: 'Private title', language: 'en-US',
    }, 'example.com');
    expect(event).toEqual({ kind: 'pageview', path: '/books/one', referrer: 'search.example' });
  });

  it('rejects private, foreign, and unsupported events', () => {
    for (const url of ['/preview/123', '/studio/', '/api/private', 'https://other.example/']) {
      expect(collectionPayload({ type: 'pageview', url }, 'example.com')).toBeNull();
    }
    expect(collectionPayload({ type: 'identify', url: '/' }, 'example.com')).toBeNull();
    expect(collectionPayload({ type: 'link', url: '/', target: 'not a host/' }, 'example.com')).toBeNull();
    expect(collectionPayload({ type: 'link', url: '/', target: 'example.com' }, 'example.com')).toBeNull();
  });

  it('keeps an outbound link as its site name and drops internal referrers', () => {
    expect(collectionPayload({ type: 'link', url: '/?q=1', target: 'Outside.Example' }, 'example.com'))
      .toEqual({ kind: 'link', path: '/', target: 'outside.example' });
    expect(collectionPayload({ type: 'pageview', url: '/', referrer: '/private?q=secret' }, 'example.com'))
      .toEqual({ kind: 'pageview', path: '/' });
    expect(clientAddress('not-an-ip')).toBeUndefined();
    expect(clientAddress('203.0.113.1, 127.0.0.1')).toBe('203.0.113.1');
  });
});
