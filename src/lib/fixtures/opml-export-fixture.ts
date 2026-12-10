// Awkward feed data that must survive an OPML export.
// Mirrors shapes found in real databases: an Atom link parsed as an object,
// an ampersand and an apostrophe in a title, a feed with no articles,
// a feed in a named group, and a feed whose folder no longer exists.
export const folders = [
	{ name: 'Tech & "Science"' },
	{ name: 'Nested <Group>' },
];

export const feeds = [
	{
		url: 'https://example.com/feed?a=1&b=2',
		title: "Bimuyu's Blog & Notes",
		website: 'https://example.com/?x=1&y=2',
	},
	{
		url: 'https://quaily.example/feed/atom',
		title: 'Quaily',
		website: { href: 'https://quaily.example', rel: 'alternate', type: 'text/html' },
		// stored by addNewFeed before the fix: an Atom link object, not text
	} as unknown as { url: string; title: string; website: string },
	{
		url: 'https://no-articles.example/rss',
		title: 'Feed With No Articles',
		website: 'https://no-articles.example',
	},
	{
		// folder id 999 does not exist in `folders`
		url: 'https://orphan.example/rss',
		title: 'Feed In A Deleted Group',
		website: 'https://orphan.example',
		folderId: 999,
	},
	{
		url: 'https://control.example/rss',
		title: 'Control\u0001Char',
		website: 'https://control.example',
	},
	{
		url: 'https://whitespace.example/rss',
		title: 'Tab\tAnd\nNewline',
		website: 'https://whitespace.example',
	},
];
