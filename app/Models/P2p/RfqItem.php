<?php

namespace App\Models\P2p;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class RfqItem extends Model
{
    use SoftDeletes;

    protected $table = 'p2p_rfq_items';

    protected $fillable = [
        'client_id', 'rfq_id', 'product_id', 'service_id', 'quantity', 'uom',
        'target_price', 'currency', 'attachment', 'sort_order',
    ];

    protected $casts = [
        'quantity'     => 'decimal:3',
        'target_price' => 'decimal:2',
    ];

    public function suppliers(): HasMany
    {
        return $this->hasMany(RfqItemSupplier::class, 'rfq_item_id');
    }
}
