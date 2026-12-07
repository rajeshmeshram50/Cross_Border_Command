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

    /**
     * Same as Module::where('slug', $slug)->value('id'), without a query each
     * time it is asked again. A missing slug is not remembered, so a module
     * seeded later is still found.
     */
    public static function idForSlug(?string $slug): ?int
    {
        if ($slug === null || $slug === '') return null;
        if (array_key_exists($slug, self::$idBySlug)) return self::$idBySlug[$slug];

        $id = static::query()->where('slug', $slug)->value('id');
        if ($id === null) return null;

        return self::$idBySlug[$slug] = (int) $id;
    }

    protected static function booted(): void
    {
        // A renamed / deleted module must not leave a stale id behind.
        static::saved(fn () => self::$idBySlug = []);
        static::deleted(fn () => self::$idBySlug = []);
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
