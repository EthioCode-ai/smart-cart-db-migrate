const { Client } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://smart_cart_d7pd_user:52F0qV5DBGBRd83Zv35LeRBMoAdH0Qou@dpg-d5k57fmr433s73ej6q90-a.ohio-postgres.render.com/smart_cart_d7pd';

const schema = `
-- ============================================
-- STORES TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS stores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    chain VARCHAR(100),
    
    address_line1 VARCHAR(255) NOT NULL,
    address_line2 VARCHAR(255),
    city VARCHAR(100) NOT NULL,
    state VARCHAR(50) NOT NULL,
    zip_code VARCHAR(20) NOT NULL,
    country VARCHAR(50) DEFAULT 'USA',
    
    latitude DECIMAL(10, 8) NOT NULL,
    longitude DECIMAL(11, 8) NOT NULL,
    
    phone VARCHAR(20),
    website VARCHAR(255),
    hours JSONB DEFAULT '{}',
    features TEXT[] DEFAULT '{}',
    
    store_size_sqft INTEGER,
    parking_spaces INTEGER,
    has_gas_station BOOLEAN DEFAULT FALSE,
    has_pharmacy BOOLEAN DEFAULT FALSE,
    has_optical BOOLEAN DEFAULT FALSE,
    has_auto_center BOOLEAN DEFAULT FALSE,
    num_checkout_lanes INTEGER,
    num_self_checkout INTEGER,
    
    is_mapped BOOLEAN DEFAULT FALSE,
    mapping_coverage_percent INTEGER DEFAULT 0,
    last_mapped_at TIMESTAMP WITH TIME ZONE,
    total_contributions INTEGER DEFAULT 0,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    is_active BOOLEAN DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_stores_location ON stores(latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_stores_chain ON stores(chain);
CREATE INDEX IF NOT EXISTS idx_stores_city_state ON stores(city, state);

-- ============================================
-- STORE AISLES
-- ============================================
CREATE TABLE IF NOT EXISTS store_aisles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    
    aisle_number VARCHAR(20) NOT NULL,
    aisle_description TEXT,
    categories TEXT[] DEFAULT '{}',
    sequence_order INTEGER,
    section VARCHAR(50),
    
    photo_url VARCHAR(500),
    
    is_verified BOOLEAN DEFAULT FALSE,
    confidence_score DECIMAL(3, 2) DEFAULT 0.00,
    contribution_count INTEGER DEFAULT 1,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    
    UNIQUE(store_id, aisle_number)
);

CREATE INDEX IF NOT EXISTS idx_store_aisles_store ON store_aisles(store_id);
CREATE INDEX IF NOT EXISTS idx_store_aisles_categories ON store_aisles USING GIN(categories);

-- ============================================
-- STORE SPECIAL AREAS
-- ============================================
CREATE TABLE IF NOT EXISTS store_special_areas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    
    area_type VARCHAR(50) NOT NULL,
    area_name VARCHAR(100),
    sequence_order INTEGER,
    is_entry_point BOOLEAN DEFAULT FALSE,
    is_exit_point BOOLEAN DEFAULT FALSE,
    
    photo_url VARCHAR(500),
    
    is_verified BOOLEAN DEFAULT FALSE,
    confidence_score DECIMAL(3, 2) DEFAULT 0.00,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_store_special_areas_store ON store_special_areas(store_id);

-- ============================================
-- LAYOUT CONTRIBUTIONS
-- ============================================
CREATE TABLE IF NOT EXISTS layout_contributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    
    aisles_contributed INTEGER DEFAULT 0,
    special_areas_contributed INTEGER DEFAULT 0,
    photos_uploaded INTEGER DEFAULT 0,
    
    points_earned INTEGER DEFAULT 0,
    bonus_points INTEGER DEFAULT 0,
    
    status VARCHAR(20) DEFAULT 'pending',
    reviewed_by UUID,
    reviewed_at TIMESTAMP WITH TIME ZONE,
    
    user_latitude DECIMAL(10, 8),
    user_longitude DECIMAL(11, 8),
    
    device_id VARCHAR(255),
    device_type VARCHAR(50),
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_layout_contributions_store ON layout_contributions(store_id);
CREATE INDEX IF NOT EXISTS idx_layout_contributions_user ON layout_contributions(user_id);

-- ============================================
-- USER REWARDS
-- ============================================
CREATE TABLE IF NOT EXISTS user_rewards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE,
    
    total_points_earned INTEGER DEFAULT 0,
    total_points_redeemed INTEGER DEFAULT 0,
    current_balance INTEGER DEFAULT 0,
    
    total_contributions INTEGER DEFAULT 0,
    total_aisles_mapped INTEGER DEFAULT 0,
    total_stores_contributed INTEGER DEFAULT 0,
    
    contributor_rank VARCHAR(20) DEFAULT 'bronze',
    badges TEXT[] DEFAULT '{}',
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================
-- PRODUCT LOCATIONS
-- ============================================
CREATE TABLE IF NOT EXISTS product_locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    aisle_id UUID REFERENCES store_aisles(id) ON DELETE SET NULL,
    
    product_name VARCHAR(255) NOT NULL,
    product_upc VARCHAR(50),
    product_brand VARCHAR(100),
    product_category VARCHAR(100),
    
    shelf_level VARCHAR(20),
    position_description TEXT,
    
    price DECIMAL(10, 2),
    
    photo_url VARCHAR(500),
    
    is_verified BOOLEAN DEFAULT FALSE,
    contributed_by UUID,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_locations_store ON product_locations(store_id);
CREATE INDEX IF NOT EXISTS idx_product_locations_upc ON product_locations(product_upc);

-- ============================================
-- HELPER FUNCTION: Calculate distance
-- ============================================
CREATE OR REPLACE FUNCTION calculate_distance(
    lat1 DECIMAL, lon1 DECIMAL,
    lat2 DECIMAL, lon2 DECIMAL
) RETURNS DECIMAL AS $$
DECLARE
    R DECIMAL := 3959;
    dlat DECIMAL;
    dlon DECIMAL;
    a DECIMAL;
    c DECIMAL;
BEGIN
    dlat := RADIANS(lat2 - lat1);
    dlon := RADIANS(lon2 - lon1);
    a := SIN(dlat/2) * SIN(dlat/2) + COS(RADIANS(lat1)) * COS(RADIANS(lat2)) * SIN(dlon/2) * SIN(dlon/2);
    c := 2 * ATAN2(SQRT(a), SQRT(1-a));
    RETURN R * c;
END;
$$ LANGUAGE plpgsql;

-- ============================================
-- FUNCTION: Get nearby stores
-- ============================================
CREATE OR REPLACE FUNCTION get_nearby_stores(
    user_lat DECIMAL,
    user_lon DECIMAL,
    radius_miles DECIMAL DEFAULT 10,
    limit_count INTEGER DEFAULT 20
) RETURNS TABLE (
    store_id UUID,
    name VARCHAR,
    chain VARCHAR,
    address_line1 VARCHAR,
    city VARCHAR,
    state VARCHAR,
    latitude DECIMAL,
    longitude DECIMAL,
    distance_miles DECIMAL,
    is_mapped BOOLEAN,
    mapping_coverage_percent INTEGER
) AS $$
BEGIN
    RETURN QUERY
    SELECT 
        s.id,
        s.name,
        s.chain,
        s.address_line1,
        s.city,
        s.state,
        s.latitude,
        s.longitude,
        calculate_distance(user_lat, user_lon, s.latitude, s.longitude) as distance_miles,
        s.is_mapped,
        s.mapping_coverage_percent
    FROM stores s
    WHERE s.is_active = TRUE
    AND calculate_distance(user_lat, user_lon, s.latitude, s.longitude) <= radius_miles
    ORDER BY distance_miles
    LIMIT limit_count;
END;
$$ LANGUAGE plpgsql;

-- ============================================
-- INSERT SAMPLE STORES
-- ============================================
INSERT INTO stores (name, chain, address_line1, city, state, zip_code, latitude, longitude, phone, features, is_mapped, mapping_coverage_percent)
VALUES 
    ('Walmart Supercenter', 'Walmart', '1234 Main Street', 'San Jose', 'CA', '95123', 37.3382, -121.8863, '(408) 555-1234', ARRAY['curbside_pickup', 'pharmacy', 'bakery'], true, 85),
    ('Target', 'Target', '5678 Oak Avenue', 'San Jose', 'CA', '95124', 37.3350, -121.8900, '(408) 555-5678', ARRAY['curbside_pickup', 'home_delivery'], true, 60),
    ('Safeway', 'Safeway', '910 Pine Road', 'San Jose', 'CA', '95125', 37.3320, -121.8950, '(408) 555-9012', ARRAY['home_delivery', 'pharmacy'], false, 0),
    ('Whole Foods Market', 'Whole Foods', '321 Organic Way', 'San Jose', 'CA', '95126', 37.3400, -121.8800, '(408) 555-3456', ARRAY['organic_section', 'deli_counter', 'bakery'], false, 0)
ON CONFLICT DO NOTHING;
`;

async function runMigration() {
  const client = new Client({
    connectionString: DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  try {
    console.log('🔌 Connecting to database...');
    await client.connect();
    console.log('✅ Connected successfully!');

    console.log('🚀 Running schema migration...');
    await client.query(schema);
    console.log('✅ Schema created successfully!');

    // Verify tables
    const result = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      ORDER BY table_name;
    `);
    
    console.log('\n📋 Tables created:');
    result.rows.forEach(row => {
      console.log(`   ✅ ${row.table_name}`);
    });

    // Count sample stores
    const storeCount = await client.query('SELECT COUNT(*) FROM stores');
    console.log(`\n🏪 Sample stores inserted: ${storeCount.rows[0].count}`);

    console.log('\n🎉 Migration completed successfully!');
    
  } catch (error) {
    console.error('❌ Migration failed:', error.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

runMigration();
