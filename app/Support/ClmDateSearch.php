<?php

namespace App\Support;

use Carbon\CarbonImmutable;

/*
| Lets a master list search box find rows by the date the list shows, e.g. "20-Nov-2026".
| The lists show created_at as DD-Mon-YYYY in the user's local time (India), while the column
| holds UTC, so a typed day becomes the UTC range of that local day.
|
| Understood: 20-Nov-2026, 20 Nov 2026, 20-November-2026, 20/11/2026, 20-11-2026, 20.11.2026,
| 2026-11-20 (a day); Nov-2026, Nov 2026, 11/2026 (a month); 20-Nov, 20 Nov (that day in any year).
| Anything else is not a date, and the search stays a plain text search.
*/
final class ClmDateSearch
{
    private const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
        'august', 'september', 'october', 'november', 'december'];

    public static function timezone(): string
    {
        return (string) config('app.display_timezone', env('APP_DISPLAY_TIMEZONE', 'Asia/Kolkata'));
    }

    /**
     * Adds "or the row's date matches the typed date" inside a search where() group.
     * Does nothing when the term is not a date.
     */
    public static function orWhereDateMatches($w, string $term, $columns = 'created_at'): void
    {
        $match = self::parse($term);
        if (!$match) return;

        // A column name, a DB::raw() expression (e.g. coalesce(a, b)), or a list of either.
        foreach (is_array($columns) ? $columns : [$columns] as $col) {
            if ($match['type'] === 'range') {
                $w->orWhereBetween($col, [$match['from'], $match['to']]);
            } else {
                // Day and month without a year: compare in local time, any year.
                $wrapped = $w->getQuery()->getGrammar()->wrap($col);
                $local = "(({$wrapped}) AT TIME ZONE 'UTC') AT TIME ZONE ?";
                $w->orWhereRaw(
                    "(EXTRACT(MONTH FROM {$local}) = ? AND EXTRACT(DAY FROM {$local}) = ?)",
                    [self::timezone(), $match['month'], self::timezone(), $match['day']],
                );
            }
        }
    }

    /** The same match in PHP, for lists built after the query. $value is a UTC date / time. */
    public static function matchesValue($value, string $term): bool
    {
        $match = self::parse($term);
        if (!$match || $value === null || $value === '' || $value === '—') return false;
        try {
            $utc = \Illuminate\Support\Carbon::parse($value, 'UTC')->utc();
        } catch (\Throwable $e) {
            return false;
        }
        if ($match['type'] === 'range') {
            $at = $utc->format('Y-m-d H:i:s');
            return $at >= $match['from'] && $at <= $match['to'];
        }
        $local = $utc->copy()->setTimezone(self::timezone());
        return (int) $local->month === $match['month'] && (int) $local->day === $match['day'];
    }

    /**
     * ['type' => 'range', 'from' => UTC 'Y-m-d H:i:s', 'to' => UTC 'Y-m-d H:i:s']
     * or ['type' => 'day_month', 'day' => int, 'month' => int], or null when not a date.
     */
    public static function parse(string $term): ?array
    {
        $t = strtolower(trim(preg_replace('/\s+/', ' ', $term)));
        if ($t === '' || strlen($t) > 30) return null;
        $sep = '[\s\-\/\.,]+';

        // 2026-11-20
        if (preg_match('/^(\d{4})[\-\/\.](\d{1,2})[\-\/\.](\d{1,2})$/', $t, $m)) {
            return self::day((int) $m[1], (int) $m[2], (int) $m[3]);
        }
        // 20-Nov-2026, 20 November 2026
        if (preg_match('/^(\d{1,2})' . $sep . '([a-z]{3,9})' . $sep . '(\d{4})$/', $t, $m)) {
            $mon = self::month($m[2]);
            return $mon ? self::day((int) $m[3], $mon, (int) $m[1]) : null;
        }
        // 20/11/2026, 20-11-2026, 20.11.2026 (day first, as the lists show it)
        if (preg_match('/^(\d{1,2})[\-\/\.](\d{1,2})[\-\/\.](\d{4})$/', $t, $m)) {
            return self::day((int) $m[3], (int) $m[2], (int) $m[1]);
        }
        // Nov-2026, November 2026
        if (preg_match('/^([a-z]{3,9})' . $sep . '(\d{4})$/', $t, $m)) {
            $mon = self::month($m[1]);
            return $mon ? self::monthRange((int) $m[2], $mon) : null;
        }
        // 11/2026, 11-2026
        if (preg_match('/^(\d{1,2})[\-\/\.](\d{4})$/', $t, $m)) {
            return self::monthRange((int) $m[2], (int) $m[1]);
        }
        // 20-Nov, 20 November
        if (preg_match('/^(\d{1,2})' . $sep . '([a-z]{3,9})$/', $t, $m)) {
            $mon = self::month($m[2]);
            $day = (int) $m[1];
            return $mon && $day >= 1 && $day <= 31 ? ['type' => 'day_month', 'day' => $day, 'month' => $mon] : null;
        }
        return null;
    }

    /** "nov", "nove", "november" and "sept" give 11 / 9; anything else gives null. */
    private static function month(string $name): ?int
    {
        if (strlen($name) < 3) return null;
        foreach (self::MONTHS as $i => $full) {
            if (str_starts_with($full, $name)) return $i + 1;
        }
        return null;
    }

    private static function day(int $y, int $mon, int $d): ?array
    {
        if (!checkdate($mon, $d, $y)) return null;
        $start = CarbonImmutable::create($y, $mon, $d, 0, 0, 0, self::timezone());
        return self::range($start, $start->addDay());
    }

    private static function monthRange(int $y, int $mon): ?array
    {
        if ($mon < 1 || $mon > 12 || $y < 1900 || $y > 2200) return null;
        $start = CarbonImmutable::create($y, $mon, 1, 0, 0, 0, self::timezone());
        return self::range($start, $start->addMonth());
    }

    private static function range(CarbonImmutable $start, CarbonImmutable $end): array
    {
        return [
            'type' => 'range',
            'from' => $start->utc()->format('Y-m-d H:i:s'),
            // Inclusive end: one second before the next local day / month starts.
            'to'   => $end->subSecond()->utc()->format('Y-m-d H:i:s'),
        ];
    }
}
