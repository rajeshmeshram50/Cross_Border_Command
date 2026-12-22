<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClmAgreementLibrary extends Model
{
    protected $table = 'clm_agreement_library';

    public const REG_HIGHLY = 'highly';
    public const REG_LESS   = 'less';
    public const REG_VALUES = [self::REG_HIGHLY, self::REG_LESS];

    /** Domestic / International sub-tabs. */
    public const SCOPE_VALUES = ['domestic', 'international'];

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'agreement_type', 'document_scope', 'title', 'purpose', 'party',
        'regulatory', 'signing', 'segment', 'segment_ids', 'agr_status', 'content',
        'docx_path', 'docx_original_name',
        'header_config', 'footer_config', 'status',
        'created_by', 'updated_by',
    ];

    protected $casts = [
        'signing'       => 'boolean',
        'header_config' => 'array',
        'footer_config' => 'array',
        'segment_ids'   => 'array',
    ];

    protected static function booted(): void
    {
        // Keep segment_ids in step with the segment text on every save path.
        static::saving(fn (self $m) => \App\Support\LibrarySegments::syncIdsOnSave($m));
        static::saved(fn (self $m) => \App\Support\ClmClauseUsage::bump((int) $m->client_id));
        static::deleted(fn (self $m) => \App\Support\ClmClauseUsage::bump((int) $m->client_id));
    }

    public function client(): BelongsTo { return $this->belongsTo(Client::class); }
    public function creator(): BelongsTo { return $this->belongsTo(User::class, 'created_by'); }
}
