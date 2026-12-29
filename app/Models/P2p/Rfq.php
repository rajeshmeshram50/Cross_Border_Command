<?php

namespace App\Models\P2p;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Rfq extends Model
{
    use SoftDeletes;

    protected $table = 'p2p_rfqs';

    protected $fillable = [
        'client_id', 'branch_id', 'code', 'category', 'sub', 'type',
        'shipment_id', 'opportunity_id', 'due_date', 'assignee_id', 'created_by',
    ];

    protected $casts = [
        'due_date' => 'date',
    ];

    public function items(): HasMany
    {
        return $this->hasMany(RfqItem::class, 'rfq_id')->orderBy('sort_order')->orderBy('id');
    }
}
