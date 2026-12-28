<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One saved edit of a deal's trade document or agreement. */
class ClmDocumentVersion extends Model
{
    public const KINDS   = ['trade_doc', 'agreement'];
    public const PARTIES = ['', 'customer', 'consignee'];

    protected $table = 'clm_document_versions';

    protected $fillable = [
        'client_id', 'branch_id', 'lead_id',
        'doc_kind', 'doc_id', 'party', 'version_no',
        'content', 'header_config', 'footer_config', 'signature_fields', 'note',
        'reviewed_at', 'reviewed_by', 'created_by',
    ];

    protected $casts = [
        'header_config'    => 'array',
        'footer_config'    => 'array',
        'signature_fields' => 'array',
        'reviewed_at'      => 'datetime',
        'version_no'       => 'integer',
        'doc_id'           => 'integer',
    ];

    public function lead(): BelongsTo     { return $this->belongsTo(Lead::class); }
    public function creator(): BelongsTo  { return $this->belongsTo(User::class, 'created_by'); }
    public function reviewer(): BelongsTo { return $this->belongsTo(User::class, 'reviewed_by'); }
}
