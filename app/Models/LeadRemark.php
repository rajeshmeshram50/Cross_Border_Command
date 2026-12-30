<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class LeadRemark extends Model
{
    protected $fillable = ['client_id', 'branch_id', 'lead_id', 'remark', 'stage', 'created_by'];

    protected $casts = ['stage' => 'integer'];

    public function lead(): BelongsTo
    {
        return $this->belongsTo(Lead::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
