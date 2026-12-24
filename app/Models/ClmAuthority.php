<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Facades\DB;

class ClmAuthority extends Model
{
    use \App\Models\Concerns\HasClmCreator;

    public const STATUS_ACTIVE   = 'active';
    public const STATUS_INACTIVE = 'inactive';
    public const STATUSES        = [self::STATUS_ACTIVE, self::STATUS_INACTIVE];
    /* Above this many matching authorities the search keeps the EXISTS form (one id list would be too long). */
    public const MATCH_ID_CAP    = 200;

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'name', 'description', 'status',
        'created_by', 'updated_by',
    ];

    public function client(): BelongsTo { return $this->belongsTo(Client::class); }

    public static function idNameMap(?int $clientId, ?array $onlyIds = null): array
    {
        if (!$clientId) return [];
        $q = static::where('client_id', $clientId);
        if ($onlyIds !== null) {
            $onlyIds = array_values(array_unique(array_filter(
                array_map('trim', $onlyIds),
                fn ($t) => $t !== '' && ctype_digit((string) $t)
            )));
            if (!$onlyIds) return [];
            $q->whereIn('id', $onlyIds);
        }
        return $q->pluck('name', 'id')->all();
    }

    public static function idsMatchingName(?int $clientId, string $term): array
    {
        $term = trim($term);
        if (!$clientId || $term === '') return [];
        return static::where('client_id', $clientId)
            ->where('name', 'ilike', '%' . addcslashes($term, '%_\\') . '%')
            ->pluck('id')->map(fn ($i) => (int) $i)->all();
    }

    public static function scopeStoredIdsIn($query, string $column, array $ids)
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        foreach (array_chunk($ids, 500) as $chunk) {
            $query->orWhere($column, '~', '(^|,[[:space:]]*)(' . implode('|', $chunk) . ')([[:space:]]*,|$)');
        }
        return $query;
    }

    /**
     * OR-match rows whose comma-separated $column holds the id of an authority whose name
     * contains $term. The matching ids are found once, then one array-overlap test per row
     * decides the match, so the cost does not grow with how many authorities match.
     */
    public static function orWhereStoredNameMatches($query, string $column, ?int $clientId, string $term)
    {
        $term = trim($term);
        if (!$clientId || $term === '') return $query;
        $col = method_exists($query, 'qualifyColumn') ? $query->qualifyColumn($column) : $column;
        $grammar = $query->getQuery()->getGrammar();

        // The matching documents are found once as a set (a hash join on the authority ids),
        // so the cost follows the number of rows, not the number of matching authorities.
        $table = (new static)->getTable();
        $outer = $query->getModel()->getTable();
        return $query->orWhereRaw(
            "{$outer}.id in (select d.id from {$outer} d cross join lateral unnest(string_to_array(replace(d.{$column}, ' ', ''), ',')) as tok"
            . " join {$table} a on a.id::text = tok where a.client_id = ? and a.name ilike ?)",
            [$clientId, '%' . addcslashes($term, '%_\\') . '%']
        );
    }

    public static function idsReferencedIn(iterable $storedValues): array
    {
        $ids = [];
        foreach ($storedValues as $v) {
            foreach (explode(',', (string) $v) as $tok) {
                $tok = trim($tok);
                if ($tok !== '') $ids[$tok] = true;
            }
        }
        return array_keys($ids);
    }

    public static function displayNames(?string $stored, array $idToName): string
    {
        if ($stored === null || trim($stored) === '') return '';
        $out = [];
        foreach (explode(',', $stored) as $tok) {
            $tok = trim($tok);
            if ($tok === '') continue;
            $out[] = $idToName[$tok] ?? $tok;
        }
        return implode(', ', $out);
    }

    public static function displayNamesList(?string $stored, array $idToName): array
    {
        if ($stored === null || trim($stored) === '') return [];
        $out = [];
        foreach (explode(',', $stored) as $tok) {
            $tok = trim($tok);
            if ($tok === '') continue;
            $out[] = $idToName[$tok] ?? $tok;
        }
        return $out;
    }

    /** Authorities of the user's branch and client-level ones, by lower-case name: [name => ['id', 'status']]. */
    public static function scopedByName(int $clientId, $branchId): array
    {
        $out = [];
        foreach (static::where('client_id', $clientId)
            ->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $branchId))
            ->get(['id', 'name', 'status']) as $a) {
            $out[mb_strtolower(trim((string) $a->name))] = ['id' => (string) $a->id, 'status' => (string) $a->status];
        }
        return $out;
    }

    /** Names of the inactive authorities among a comma-separated id list. */
    public static function inactiveNames(string $ids, ?int $clientId): array
    {
        $list = array_values(array_filter(array_map('trim', explode(',', $ids)), fn ($t) => ctype_digit($t)));
        if (!$list || !$clientId) return [];
        return static::where('client_id', $clientId)->whereIn('id', $list)->where('status', 'inactive')
            ->orderBy('name')->pluck('name')->all();
    }

    /**
     * The authority scope for saving a row in $rowBranch. A client admin or client user may name any
     * authority of the client: their picker lists every branch's authorities. Branch users keep
     * their branch's authorities plus the client-level ones.
     */
    public static function scopeFor($user, ?int $rowBranch)
    {
        if (in_array($user?->user_type, ['super_admin', 'client_admin', 'client_user'], true)) {
            return self::ANY_BRANCH;
        }
        return $rowBranch;
    }

    public const ANY_BRANCH = '*';

    /** $branchId: the row's branch (its authorities plus client-level ones), or ANY_BRANCH for the whole client. */
    public static function normalizeIds(?string $input, ?int $clientId, $branchId = null): string
    {
        if ($input === null || trim($input) === '' || !$clientId) return '';

        $tokens = array_values(array_filter(
            array_map('trim', explode(',', $input)),
            fn ($t) => $t !== ''
        ));
        if (!$tokens) return '';

        $ids   = array_values(array_filter($tokens, fn ($t) => ctype_digit($t)));
        $names = array_values(array_filter($tokens, fn ($t) => !ctype_digit($t)));

        $byId = $byName = [];
        $q = static::where('client_id', $clientId)
            ->when($branchId !== self::ANY_BRANCH, fn ($b) => $b->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $branchId)))
            ->where(function ($w) use ($ids, $names) {
            if ($ids)   $w->orWhereIn('id', $ids);
            if ($names) {
                $w->orWhereIn(
                    DB::raw('LOWER(TRIM(name))'),
                    array_map(fn ($n) => mb_strtolower(trim($n)), $names)
                );
            }
        });
        foreach ($q->get(['id', 'name']) as $a) {
            $byId[(string) $a->id] = (string) $a->id;
            $byName[mb_strtolower(trim($a->name))] = (string) $a->id;
        }

        $out = [];
        foreach ($tokens as $tok) {
            $id = $byId[$tok] ?? $byName[mb_strtolower($tok)] ?? null;
            if ($id !== null) $out[$id] = true;
        }
        return implode(', ', array_keys($out));
    }

    public static function canonicalIds(?string $stored): string
    {
        $ids = array_unique(array_filter(array_map('trim', explode(',', (string) $stored)), fn ($t) => $t !== ''));
        sort($ids, SORT_NATURAL);
        return implode(',', $ids);
    }

    public static function sameIdSet(?string $a, ?string $b): bool
    {
        return static::canonicalIds($a) === static::canonicalIds($b);
    }

    public static function storedContainsId(?string $stored, int $id): bool
    {
        if ($stored === null) return false;
        foreach (explode(',', $stored) as $tok) {
            if (trim($tok) === (string) $id) return true;
        }
        return false;
    }
}
