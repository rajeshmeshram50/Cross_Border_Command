<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Module extends Model
{
    /** Module ids by slug, remembered for the process (ids never change once seeded). */
    private static array $idBySlug = [];

    /** The whole slug => id map as last read from the cache (a missing slug still reads it again). */
    private static ?array $slugMap = null;

    private const SLUG_MAP_CACHE_KEY  = 'modules:slug_id_map';
    private const SLUG_MAP_TTL_SECONDS = 86400;

    /** The active catalogue the Permissions screen lists — same lifetime, same busting. */
    public const ACTIVE_LIST_CACHE_KEY = 'modules:active_list';

    /**
     * Same as Module::where('slug', $slug)->value('id'), without a query each
     * time it is asked again. A missing slug is not remembered, so a module
     * seeded later is still found.
     */
    public static function idForSlug(?string $slug): ?int
    {
        if ($slug === null || $slug === '') return null;
        if (array_key_exists($slug, self::$idBySlug)) return self::$idBySlug[$slug];
        // The map already read in this process has the slug: no cache read per slug (DB cache = one query each).
        if (self::$slugMap !== null && isset(self::$slugMap[$slug])) return self::$idBySlug[$slug] = (int) self::$slugMap[$slug];

        /* The whole map in one cached read. The static memo above is empty on
           every request (a fresh PHP process), so a bundle touching seven
           modules paid seven queries for a table that changes on deploy.
           Busted by booted() below, so a newly seeded module still appears. */
        $map = self::$slugMap = \Illuminate\Support\Facades\Cache::remember(
            self::SLUG_MAP_CACHE_KEY,
            self::SLUG_MAP_TTL_SECONDS,
            fn () => static::query()->pluck('id', 'slug')->all(),
        );

        $id = $map[$slug] ?? null;
        if ($id === null) return null;

        return self::$idBySlug[$slug] = (int) $id;
    }

    /** Drops both the per-process memo and the shared cached map. */
    public static function forgetSlugMap(): void
    {
        self::$idBySlug = [];
        self::$slugMap = null;
        \Illuminate\Support\Facades\Cache::forget(self::SLUG_MAP_CACHE_KEY);
        \Illuminate\Support\Facades\Cache::forget(self::ACTIVE_LIST_CACHE_KEY);
    }

    /** TTL shared with the slug map — both describe a table that changes on deploy. */
    public static function listTtlSeconds(): int
    {
        return self::SLUG_MAP_TTL_SECONDS;
    }

    protected static function booted(): void
    {
        // A renamed / deleted module must not leave a stale id behind —
        // in this process or in the cached map the other processes read.
        static::saved(fn () => self::forgetSlugMap());
        static::deleted(fn () => self::forgetSlugMap());
    }

    protected $fillable = [
        'parent_id',
        'name',
        'slug',
        'icon',
        'description',
        'route_name',
        'route_prefix',
        'sort_order',
        'is_active',
        'is_default',
    ];

    protected function casts(): array
    {
        return [
            'sort_order' => 'integer',
            'is_active' => 'boolean',
            'is_default' => 'boolean',
        ];
    }

    public function parent(): BelongsTo
    {
        return $this->belongsTo(Module::class, 'parent_id');
    }

    public function children(): HasMany
    {
        return $this->hasMany(Module::class, 'parent_id')->orderBy('sort_order');
    }

    public function plans(): BelongsToMany
    {
        return $this->belongsToMany(Plan::class, 'plan_modules')
            ->withPivot('access_level', 'usage_limit', 'notes')
            ->withTimestamps();
    }

    public function permissions(): HasMany
    {
        return $this->hasMany(Permission::class);
    }

    public function isParent(): bool
    {
        return is_null($this->parent_id);
    }

    public function hasChildren(): bool
    {
        return $this->children()->exists();
    }
}
