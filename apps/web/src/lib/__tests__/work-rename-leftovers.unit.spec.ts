import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MESSAGES = join(process.cwd(), 'messages');

// The rename from Directory to Work left the old noun's agreement, and turned some other words into Work.
const LEFTOVERS: Record<string, RegExp[]> = {
    it: [
        /(?<!\p{L})(?:la|una|questa|quella|tua|mia|nuova|prima|nessuna) lavor[oi](?!\p{L})/iu,
        /(?<!\p{L})(?:della|nella|alla|dalla|sulla) lavor[oi](?!\p{L})/iu,
        /(?<!\p{L})(?:le|delle|nelle|alle|dalle|sulle|tue|mie|tutte) lavori(?!\p{L})/iu,
        /(?<!\p{L})ogni lavori(?!\p{L})/iu,
        /(?<!\p{L})lavor[oi] (?:\p{L}+ )?(?:creat|aggiornat|eliminat|collegat|ignorat)[ae](?!\p{L})/iu,
        /(?<!\p{L})(?:incluse lavori|lavori belle)(?!\p{L})/iu,
        /^(?:Crea|Elimina|Importa|Ricarica|Distribuisci) Lavori(?: con AI| Manualmente| da GitHub)?$/iu,
        /pulsante 'Crea Lavori'/u,
        /lavori vuoi creare, quali elementi deve(?!\p{L})/u,
    ],
    ru: [
        /(?<!\p{L})(создать|создайте|удалить|импортировать|обновить|связать|настройте|сгенерируйте|редактировать|заполнить) работа(?!\p{L})/iu,
        /(?<!\p{L})(ваш|свой|этот|новый|первый|мой|каждый|какой) (AI-)?работа(?!\p{L})/iu,
        /(?<!\p{L})(вашего|этого|своего|каждого) работы(?!\p{L})/iu,
        /(?<!\p{L})(вашем|этом|этому) работе(?!\p{L})/iu,
        /работаом/iu,
        /(?<!\p{L})работа (успешно )?(создан|обновлён|обновлен|удалён|удален|связан|заполнен)(?!\p{L})/iu,
        /(?<!\p{L})работа будет готов(?!\p{L})/iu,
        /(?<!\p{L})какой работа вы хотите создать, какие элементы он должен(?!\p{L})/iu,
    ],
    uk: [
        /роботау/iu,
        /роботаом/iu,
        /(?<!\p{L})(створити|створіть|видалити|імпортувати|оновити|підключити|налаштуйте|згенеруйте|редагувати|заповнити|перестворити|запропонувати) робота(?!\p{L})/iu,
        /(?<!\p{L})(ваш|свій|цей|новий|мій|кожен|який|перший) робота(?!\p{L})/iu,
        /(?<!\p{L})робота (успішно )?(створено|оновлено|видалено|підключено)(?!\p{L})/iu,
        /(?<!\p{L})про робота(?!\p{L})/iu,
        /(?<!\p{L})робота буде готовий(?!\p{L})/iu,
        /(?<!\p{L})який робота ви хочете створити, які елементи він повинен(?!\p{L})/iu,
    ],
    pl: [
        /prac(?:aami|aach|eem)(?!\p{L})/iu,
        /(?<!\p{L})(?:swój|mój|twój|nowy|ten|każdy|jaki|świetny|pierwszy) praca(?!\p{L})/iu,
        /(?<!\p{L})(?:tego|tym|każdego|konkretnego|domyślnego|swoim) pracy(?!\p{L})/iu,
        /(?<!\p{L})praca (?:pomyślnie )?(?:utworzony|zaktualizowany|usunięty|połączony)(?!\p{L})/iu,
        /(?<!\p{L})praca (?:\p{L}+ )?(?:został|był|miał|gotowy|odnosił)(?!\p{L})/iu,
        /(?<!\p{L})(?:utwórz|usuń|importuj|odtwórz|skonfiguruj|stwórz|wygeneruj|zasugeruj|wdrożyć|utworzyć|wypełnić|edytować|na) praca(?!\p{L})/iu,
        /(?<!\p{L})praca katalogujące(?!\p{L})/iu,
        /pracy, aby wypełnić go(?!\p{L})/iu,
        /praca będzie miał dane, możemy go(?!\p{L})/iu,
        /jakie elementy powinien(?!\p{L})/iu,
    ],
    hi: [
        /कार्य(?:ज\u093C|\u095B|एँ|ओं)/u,
        /(?<![\p{L}\p{M}])(?:आपकी|अपनी|मेरी) (?:AI-संचालित )?कार्य (?:(?:को|में|के|का|पर)(?![\p{L}\p{M}])|तैनात|बना|कॉन|सेटअप|तैयार|दिखा|विषय|प्रबंधित)/u,
        /(?<![\p{L}\p{M}])मेरी (?:अद्भुत )?कार्य$/u,
        /(?<![\p{L}\p{M}])(?:नई|पहली) (?:AI-संचालित )?कार्य(?: बना| आइटम|$)/u,
        /(?<![\p{L}\p{M}])कार्य (?:सफलतापूर्वक )?(?:बनाई|हटाई|अपडेट की|हटा दी|लिंक हो) गई/u,
        /(?<![\p{L}\p{M}])कार्य (?:बनाई जा|(?:उत्पन्न|जेनरेट|आयात|सेटअप) हो) रही/u,
        /(?<![\p{L}\p{M}])कोई कार्य नहीं मिली/u,
        /(?<![\p{L}\p{M}])कार्य [^।]{0,40}संदर्भित करेगी/u,
        /(?<![\p{L}\p{M}])(?:की|वाली) कार्य (?:बना|उत्पन्न)/u,
        /(?<![\p{L}\p{M}])(?:आपकी|अपनी) सभी कार्य(?:,|$)/u,
    ],
    fr: [
        /(?<!\p{L})[Ll]['’][Tt]ravail(?!\p{L})/u,
        /(?<!\p{L})[Dd]['’][Tt]rava(?:il|ux)(?!\p{L})/u,
        /(?<!\p{L})[Cc]et [Tt]ravail(?!\p{L})/u,
        /(?<!\p{L})[Nn]ouvel [Tt]ravail(?!\p{L})/u,
    ],
    he: [
        /(?<!\p{L})העבודה הראשון(?!\p{L})/u,
        /(?:^|(?<!\p{L})כל )עבודה הוא(?!\p{L})/u,
        /הפריסה ופרסמו אותו(?!\p{L})/u,
        /(?<!\p{L})העבודה(?: שלך| שלכם)?(?: עדיין)? לא מכיל(?!\p{L})/u,
    ],
    nl: [
        /(?<!\p{L})elke werk(?![\p{L}-])/iu,
        /(?<!(?:het|dit|dat|je|jouw|uw|mijn|ons|onze|hun|zijn|haar) )(?<!\p{L})nieuwe werk(?![\p{L}-])/iu,
    ],
    tr: [/(?<!\p{L})[İi]şizi(?!\p{L})/u, /(?<!\p{L})[İi]ş[ıu]n[ıu]z/u],
    de: [/werkse(?!\p{L})/iu],
    bg: [/(?<!\p{L})нов [Рр]абот[аи](?!\p{L})/u],
    ar: [/(?<![\p{L}\p{M}])أنشئ أعمال جميلة/u],
};

const WRONG_BY_KEY: Record<string, Array<[key: string, broken: RegExp]>> = {
    it: [
        ['dashboard.workDetail.settings.websiteConfig.sections.homepage.viewList', /lavor/iu],
        ['dashboard.workCreation.ai.examplePrompts.1.prompt', /lavor/iu],
        ['dashboard.workCreation.manual.descriptionPlaceholder', /lavor/iu],
        ['dashboard.workCreation.import.supportedFormats.awesomeReadme.description', /lavor/iu],
    ],
    ar: [['dashboard.workCard.role.manager', /عمل/u]],
    vi: [
        ['auth.forgotPassword.success.checkSpam', /công việc/iu],
        ['dashboard.workCreation.import.supportedFormats.dataRepo.description', /công việc/iu],
    ],
    uk: [
        ['dashboard.workDetail.schedule.card.empty.description', /каталоз/iu],
        ['dashboard.workDetail.items.subtitle', /каталоз/iu],
        ['dashboard.workDetail.items.noItemsDescription', /каталоз/iu],
        ['dashboard.workDetail.items.addModal.featuredHelp', /каталоз/iu],
        ['dashboard.workDetail.settings.committer.description', /каталоз/iu],
        ['dashboard.workCard.status.active', /^Активний$/u],
        ['dashboard.workCard.status.idle', /^Неактивний$/u],
    ],
    ru: [
        ['dashboard.workCard.status.active', /^Активен$/u],
        ['dashboard.workCard.status.idle', /^Неактивен$/u],
        ['dashboard.workCard.shared.tooltip', /^Предоставлен /u],
        ['dashboard.workDetail.info.created', /^Создан$/u],
    ],
};

// Thai still says งาน for both sidebar labels; it waits for a decision on its Works label.
const SIDEBAR_SAME_FOR_NOW = new Set(['th']);

type Entry = [key: string, text: string];

function childKey(prefix: string, key: string): string {
    if (prefix === '') {
        return key;
    }
    return `${prefix}.${key}`;
}

function entriesOf(node: unknown, prefix: string): Entry[] {
    if (typeof node === 'string') {
        return [[prefix, node]];
    }
    if (node === null || typeof node !== 'object') {
        return [];
    }
    return Object.entries(node).flatMap(([key, child]) => entriesOf(child, childKey(prefix, key)));
}

function readEntries(locale: string): Entry[] {
    const file = join(MESSAGES, `${locale}.json`);
    return entriesOf(JSON.parse(readFileSync(file, 'utf8')), '');
}

function isBroken(text: string | undefined, pattern: RegExp): boolean {
    if (text === undefined) {
        return true;
    }
    return pattern.test(text);
}

function isLocaleFile(file: string): boolean {
    return file.endsWith('.json');
}

function localeOf(file: string): string {
    return file.slice(0, -'.json'.length);
}

const SIDEBAR_LOCALES = readdirSync(MESSAGES)
    .filter(isLocaleFile)
    .map(localeOf)
    .filter((locale) => !SIDEBAR_SAME_FOR_NOW.has(locale));

describe('the Work name after the rename', () => {
    it.each(Object.keys(LEFTOVERS))('%s keeps none of the old noun agreement', (locale) => {
        const patterns = LEFTOVERS[locale];
        const broken = readEntries(locale).filter(([, text]) =>
            patterns.some((pattern) => pattern.test(text)),
        );
        expect(broken).toEqual([]);
    });

    it.each(Object.keys(WRONG_BY_KEY))(
        '%s keeps none of the listed strings the rename broke',
        (locale) => {
            const texts = new Map(readEntries(locale));
            const broken = WRONG_BY_KEY[locale]
                .filter(([key, pattern]) => isBroken(texts.get(key), pattern))
                .map(([key]) => [key, texts.get(key)]);
            expect(broken).toEqual([]);
        },
    );

    it.each(SIDEBAR_LOCALES)('%s names Works and Tasks differently in the sidebar', (locale) => {
        const texts = new Map(readEntries(locale));
        const works = texts.get('dashboard.sidebar.navigation.works');
        const tasks = texts.get('dashboard.sidebar.navigation.tasks');
        expect(works).toBeDefined();
        expect(works).not.toEqual(tasks);
    });
});
