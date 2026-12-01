<?php

namespace App\Models;

use App\Models\Masters\Conditions;
use App\Models\Masters\GstPercentage;
use App\Models\Masters\HazClass;
use App\Models\Masters\HsnCodes;
use App\Models\Masters\PackagingMaterial;
use App\Models\Masters\Segments;
use App\Models\Masters\Uom;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Product extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'client_id', 'branch_id', 'created_by',
        'product_code', 'name', 'generic_name', 'description', 'brand',
        'segment_id', 'haz_type', 'haz_class_id', 'uom_id', 'hsn_id',
        'condition_id', 'packaging_material_id', 'confidential_info',
        'cold_chain', 'cold_chain_temp_min', 'cold_chain_temp_max',
        'expires_after_days', 'best_before_days', 'scrap_alert_days', 'send_alert_days',
        'primary_image', 'secondary_images', 'product_attachment',
        'base_price', 'gst_id', 'gst_amount', 'total_price', 'mark_bottom',
        'net_weight', 'gross_weight', 'length_cm', 'width_cm', 'height_cm',
        'batch_no', 'serial_no', 'cat_no', 'lot_no',
        'status', 'step_completed', 'zoho_item_id',
    ];

    protected $casts = [
        'secondary_images' => 'array',
        'base_price'       => 'decimal:2',
        'gst_amount'       => 'decimal:2',
        'total_price'      => 'decimal:2',
        'net_weight'       => 'decimal:3',
        'gross_weight'     => 'decimal:3',
        'length_cm'        => 'decimal:2',
        'width_cm'         => 'decimal:2',
        'height_cm'        => 'decimal:2',
        'step_completed'   => 'integer',
        'cold_chain'       => 'boolean',
        'cold_chain_temp_min' => 'decimal:2',
        'cold_chain_temp_max' => 'decimal:2',
        'expires_after_days'  => 'integer',
        'best_before_days'    => 'integer',
        'scrap_alert_days'    => 'integer',
        'send_alert_days'     => 'integer',
    ];

    /** Shelf-life fields counted back from the expiry date — each must be < expires_after_days. */
    public const SHELF_BEFORE_EXPIRY = [
        'best_before_days' => 'Best Before',
        'scrap_alert_days' => 'Scrap Alert',
        'send_alert_days'  => 'Send Alert',
    ];

    public const MAX_IMAGES = 10;

    protected $appends = ['primary_image_url', 'secondary_images_url', 'product_attachment_url', 'images'];

    /**
     * Shelf-life rule shared by the form and the bulk import. $v holds the final
     * values (null = not set). Returns [field => message] for every broken rule.
     */
    public static function shelfLifeErrors(array $v): array
    {
        $exp    = $v['expires_after_days'] ?? null;
        $errors = [];

        if ($exp !== null && (int) $exp < 1) {
            $errors['expires_after_days'] = 'Expires After must be at least 1 day.';
        }
        foreach (self::SHELF_BEFORE_EXPIRY as $field => $label) {
            $val = $v[$field] ?? null;
            if ($val === null) continue;
            if ($exp === null) {
                $errors[$field] = "{$label} is counted back from the expiry date — set Expires After first.";
            } elseif ((int) $val >= (int) $exp) {
                $errors[$field] = "{$label} must be less than Expires After ({$exp} days).";
            }
        }
        return $errors;
    }

    private static function usablePath($p): bool
    {
        return is_string($p) && $p !== '' && !str_starts_with($p, 'blob:');
    }

    /**
     * Single "Product Images" list: the primary image first, then the rest.
     * Storage stays in primary_image / secondary_images so every existing reader
     * (putaway scan, Zoho sync, PDFs) keeps working unchanged.
     */
    public function getImagesAttribute(): array
    {
        $out = [];
        if (self::usablePath($this->primary_image)) {
            $out[] = ['path' => $this->primary_image, 'url' => file_url($this->primary_image), 'is_primary' => true];
        }
        foreach ((array) ($this->secondary_images ?? []) as $p) {
            if (self::usablePath($p)) {
                $out[] = ['path' => $p, 'url' => file_url($p), 'is_primary' => false];
            }
        }
        return $out;
    }

    public function getPrimaryImageUrlAttribute(): ?string
    {
        $p = $this->primary_image;
        if (!$p || str_starts_with((string) $p, 'blob:')) {
            return null;
        }
        return file_url($p);
    }

    public function getProductAttachmentUrlAttribute(): ?string
    {
        $p = $this->product_attachment;
        if (!$p || str_starts_with((string) $p, 'blob:')) {
            return null;
        }
        return file_url($p);
    }

    public function getSecondaryImagesUrlAttribute(): array
    {
        if (!is_array($this->secondary_images)) {
            return [];
        }
        return collect($this->secondary_images)
            ->filter(fn ($v) => is_string($v) && $v !== '' && !str_starts_with($v, 'blob:'))
            ->map(fn ($p) => file_url((string) $p))
            ->filter()
            ->values()
            ->all();
    }

    public function client(): BelongsTo
    {
        return $this->belongsTo(Client::class);
    }

    public function branch(): BelongsTo
    {
        return $this->belongsTo(Branch::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function segment(): BelongsTo
    {
        return $this->belongsTo(Segments::class, 'segment_id');
    }

    public function hazClass(): BelongsTo
    {
        return $this->belongsTo(HazClass::class, 'haz_class_id');
    }

    public function uom(): BelongsTo
    {
        return $this->belongsTo(Uom::class, 'uom_id');
    }

    public function hsn(): BelongsTo
    {
        return $this->belongsTo(HsnCodes::class, 'hsn_id');
    }

    public function condition(): BelongsTo
    {
        return $this->belongsTo(Conditions::class, 'condition_id');
    }

    public function packagingMaterial(): BelongsTo
    {
        return $this->belongsTo(PackagingMaterial::class, 'packaging_material_id');
    }

    public function gstPercentage(): BelongsTo
    {
        return $this->belongsTo(GstPercentage::class, 'gst_id');
    }

    public function qcRecords(): HasMany
    {
        return $this->hasMany(ProductQcRecord::class);
    }

    public function vendorMaps(): HasMany
    {
        return $this->hasMany(ProductVendorMap::class);
    }

    public function nextStep(): int
    {
        return min(($this->step_completed ?? 0) + 1, 4);
    }
}
