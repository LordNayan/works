import {
    CLASSIC_CHAT_POSITIONS,
    DIRECTORY_CHAT_POSITIONS,
    type DirectoryChatConfig,
} from '@ever-works/contracts';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { cn } from '@/lib/utils/cn';

type Position = DirectoryChatConfig['position'];

type Placement = (typeof DIRECTORY_CHAT_POSITIONS)[number];

// All illustrations share one 80 × 46 frame. Coordinates describe the content and chat regions.
const previews = {
    'sidebar-left': { x: 27, width: 46, chatX: 5, chatWidth: 18 },
    'sidebar-right': { x: 7, width: 46, chatX: 57, chatWidth: 18 },
    'floating-left': { x: 7, width: 66, chatX: 12, chatWidth: 0 },
    'floating-right': { x: 7, width: 66, chatX: 68, chatWidth: 0 },
    page: { x: 0, width: 0, chatX: 21, chatWidth: 38 },
    canvas: { x: 41, width: 32, chatX: 5, chatWidth: 32 },
} satisfies Record<Placement, { x: number; width: number; chatX: number; chatWidth: number }>;

function Preview({ position }: { position: Placement }) {
    const { x, width, chatX, chatWidth } = previews[position];
    const side = chatWidth === 18;
    return (
        <svg aria-hidden="true" className="w-20 max-w-full" viewBox="0 0 80 46" fill="none">
            <rect x="1" y="1" width="78" height="44" rx="4" stroke="currentColor" opacity=".45" />
            <path d="M1 9H79M6 5H17" stroke="currentColor" opacity=".45" />
            {width > 0 && (
                <g fill="currentColor" opacity=".2">
                    <rect x={x} y="14" width={width * 0.65} height="3" rx="1.5" />
                    <rect x={x} y="21" width={width} height="6" rx="1" />
                    <rect x={x} y="30" width={width} height="6" rx="1" />
                </g>
            )}
            {chatWidth === 0 ? (
                <g transform={`translate(${chatX}, 34)`}>
                    <circle r="7" fill="currentColor" />
                    <path d="M-3 -2H3V2H0L-2 4V2H-3Z" className="fill-white dark:fill-black" />
                </g>
            ) : (
                <g transform={`translate(${chatX}, 13)`} fill="currentColor">
                    <rect width={chatWidth} height="28" rx="2" opacity=".16" />
                    <rect x="3" y="4" width={side ? 8 : 17} height="4" rx="2" />
                    <rect
                        x={side ? 7 : 16}
                        y="11"
                        width={side ? 8 : 13}
                        height="4"
                        rx="2"
                        opacity=".65"
                    />
                    <rect x="3" y="21" width={chatWidth - 6} height="3" rx="1.5" />
                </g>
            )}
        </svg>
    );
}

export function DirectoryChatPosition({
    value,
    classic,
    onChange,
}: {
    value: Position;
    classic: boolean;
    onChange: (position: Position) => void;
}) {
    const t = useTranslations('dashboard.workDetail.settings.directoryChat');
    const name = useId();
    return (
        <fieldset>
            <legend className="mb-2 font-medium">{t('placement')}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {DIRECTORY_CHAT_POSITIONS.map((position) => (
                    <label
                        key={position}
                        className={cn(
                            'flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-lg border p-3 text-center text-xs font-medium focus-within:ring-2 focus-within:ring-primary-500',
                            value === position
                                ? 'border-primary-500 bg-primary-500/5 text-primary-700 dark:text-primary-400'
                                : 'border-card-border hover:bg-surface dark:border-border-secondary-dark dark:hover:bg-surface-dark',
                        )}
                    >
                        <input
                            type="radio"
                            className="sr-only"
                            name={name}
                            checked={value === position}
                            onChange={() => onChange(position)}
                        />
                        <Preview position={position} />
                        {t(position)}
                    </label>
                ))}
            </div>
            {classic && (
                <details
                    className="mt-3 text-xs"
                    open={CLASSIC_CHAT_POSITIONS.some((p) => p === value)}
                >
                    <summary className="w-fit cursor-pointer">{t('classicLayouts')}</summary>
                    <div className="mt-2 flex flex-wrap gap-4">
                        {CLASSIC_CHAT_POSITIONS.map((position) => (
                            <label key={position} className="flex items-center gap-2">
                                <input
                                    name={name}
                                    type="radio"
                                    checked={position === value}
                                    onChange={() => onChange(position)}
                                />
                                {t(position)}
                            </label>
                        ))}
                    </div>
                </details>
            )}
        </fieldset>
    );
}
