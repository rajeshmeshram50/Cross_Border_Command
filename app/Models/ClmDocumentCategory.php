<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClmDocumentCategory extends Model
{
    protected $table = 'clm_document_categories';

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'short_code', 'name', 'status',
        'created_by', 'updated_by',
    ];

    public function client(): BelongsTo { return $this->belongsTo(Client::class); }
}
