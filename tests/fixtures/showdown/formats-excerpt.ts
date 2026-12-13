// Excerpt of smogon/pokemon-showdown config/formats.ts (MIT), fetched 2026-12-13.
// Used by tests/legality.test.js to check that cli/lib/psData.js still reads the real file layout.
export const Formats = [
	{
		name: "[Gen 9 Champions] OU",
		mod: 'champions',
		ruleset: ['Standard'],
		banlist: ['AG', 'Uber', 'Moody', 'Damp Rock', 'King\'s Rock', 'Light Clay', 'Quick Claw', 'Baton Pass', 'Last Respects', 'Shed Tail'],
	},
	{
		name: "[Gen 9 Champions] National Dex",
		mod: 'champions',
		ruleset: ['Standard NatDex'],
		banlist: [
			'ND Uber', 'ND AG', 'Arena Trap', 'Moody', 'Power Construct', 'Shadow Tag', 'King\'s Rock',
			'Quick Claw', 'Razor Fang', 'Assist', 'Baton Pass', 'Last Respects', 'Shed Tail',
		],
	},
	{
		name: "[Gen 9] Doubles OU",
		mod: 'gen9',
		gameType: 'doubles',
		ruleset: ['Standard Doubles', 'Evasion Abilities Clause'],
		banlist: ['DUber', 'Shadow Tag', 'Commander'],
	},
	{
		name: "[Gen 9 Champions] Doubles OU",
		mod: 'champions',
		gameType: 'doubles',
		ruleset: ['Standard Doubles', 'Evasion Abilities Clause'],
		banlist: ['DUber'],
	},
	{
		name: "[Gen 9 Champions] VGC 2026 Reg M-D",
		mod: 'champions',
		gameType: 'doubles',
		bestOfDefault: true,
		ruleset: ['Flat Rules', 'VGC Timer', 'Open Team Sheets'],
	},
	{
		name: "[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)",
		mod: 'champions',
		gameType: 'doubles',
		ruleset: ['Flat Rules', 'VGC Timer', 'Force Open Team Sheets', 'Best of = 3'],
	},
	{
		name: "[Gen 9 Champions] BSS Reg M-D",
		mod: 'champions',
		bestOfDefault: true,
		ruleset: ['Flat Rules', 'VGC Timer'],
	},
	{
		name: "[Gen 9 Champions] BSS Reg M-C",
		mod: 'champions',
		searchShow: false,
		bestOfDefault: true,
		ruleset: ['Flat Rules', 'VGC Timer'],
		banlist: [
			'Cobalion', 'Cryogonal', 'Dondozo', 'Flamigo', 'Flygon', 'Grafaiai', 'Greninja-Bond', 'Grumpig',
			'Heatran', 'Kecleon', 'Latias', 'Latios', 'Porygon-Z', 'Regice', 'Regidrago', 'Regieleki',
			'Regigigas', 'Regirock', 'Registeel', 'Seviper', 'Tatsugiri', 'Terrakion', 'Virizion', 'Zangoose',
			'Adrenaline Orb', 'Assault Vest', 'Choice Band', 'Choice Specs', 'Flame Orb', 'Heatranite',
			'Latiasite', 'Latiosite', 'Mirror Herb', 'Tatsugirinite', 'Toxic Orb', 'Weakness Policy',
		],
	},
	{
		name: "[Gen 9 Champions] Random Doubles Battle",
		// TODO: Change to old mod
		mod: 'champions',
		gameType: 'doubles',
		team: 'random',
		bestOfDefault: true,
		ruleset: ['Obtainable', 'Species Clause', 'Cancel Mod', 'Sleep Clause Mod', 'Illusion Level Mod', 'Level Clause Mod'],
	},
	{
		name: "[Gen 9 Champions] VGC 2026 Reg M-C",
		mod: 'champions',
		gameType: 'doubles',
		bestOfDefault: true,
		ruleset: ['Flat Rules', 'VGC Timer', 'Open Team Sheets'],
		banlist: [
			'Cobalion', 'Cryogonal', 'Dondozo', 'Flamigo', 'Flygon', 'Grafaiai', 'Greninja-Bond', 'Grumpig',
			'Heatran', 'Kecleon', 'Latias', 'Latios', 'Porygon-Z', 'Regice', 'Regidrago', 'Regieleki',
			'Regigigas', 'Regirock', 'Registeel', 'Seviper', 'Tatsugiri', 'Terrakion', 'Virizion', 'Zangoose',
			'Adrenaline Orb', 'Assault Vest', 'Choice Band', 'Choice Specs', 'Flame Orb', 'Heatranite',
			'Latiasite', 'Latiosite', 'Mirror Herb', 'Tatsugirinite', 'Toxic Orb', 'Weakness Policy',
		],
	},
	{
		name: "[Gen 9 Champions] VGC 2026 Reg M-C (Bo3)",
		mod: 'champions',
		gameType: 'doubles',
		ruleset: ['Flat Rules', 'VGC Timer', 'Force Open Team Sheets', 'Best of = 3'],
		banlist: [
			'Cobalion', 'Cryogonal', 'Dondozo', 'Flamigo', 'Flygon', 'Grafaiai', 'Greninja-Bond', 'Grumpig',
			'Heatran', 'Kecleon', 'Latias', 'Latios', 'Porygon-Z', 'Regice', 'Regidrago', 'Regieleki',
			'Regigigas', 'Regirock', 'Registeel', 'Seviper', 'Tatsugiri', 'Terrakion', 'Virizion', 'Zangoose',
			'Adrenaline Orb', 'Assault Vest', 'Choice Band', 'Choice Specs', 'Flame Orb', 'Heatranite',
			'Latiasite', 'Latiosite', 'Mirror Herb', 'Tatsugirinite', 'Toxic Orb', 'Weakness Policy',
		],
	},
];
