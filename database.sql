-- EcoTrack schema + sample data (run inside your existing cloud database)

DROP TABLE IF EXISTS collections;
DROP TABLE IF EXISTS pickup_requests;
DROP TABLE IF EXISTS bins;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('resident','collector') NOT NULL DEFAULT 'resident',
  eco_points INT NOT NULL DEFAULT 0,               -- earned by residents
  total_collected_kg DECIMAL(10,2) NOT NULL DEFAULT 0,  -- accumulated by collectors
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE bins (
  id INT AUTO_INCREMENT PRIMARY KEY,
  owner_id INT NOT NULL,
  location VARCHAR(150) NOT NULL,
  waste_type ENUM('general','recyclable','organic','hazardous') NOT NULL,
  capacity_kg DECIMAL(8,2) NOT NULL,
  current_fill_kg DECIMAL(8,2) NOT NULL DEFAULT 0,
  status ENUM('active','full','maintenance') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE pickup_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  bin_id INT NOT NULL,
  resident_id INT NOT NULL,
  notes VARCHAR(255) NULL,
  status ENUM('pending','completed') NOT NULL DEFAULT 'pending',
  requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (bin_id) REFERENCES bins(id) ON DELETE CASCADE,
  FOREIGN KEY (resident_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE collections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL UNIQUE,
  collector_id INT NOT NULL,
  weight_kg DECIMAL(8,2) NOT NULL,
  points_awarded INT NOT NULL,
  collected_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES pickup_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (collector_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Demo accounts (password for all: password123)
INSERT INTO users (full_name, email, password_hash, role, eco_points) VALUES
('Maria Santos',  'maria@ecotrack.test',  '$2b$10$Q4OMoSIDByv9pjH9POXSHOhSiPtS3aw5ObnGQahQ6KM/UChnRZJIK', 'resident', 40),
('Jose Reyes',    'jose@ecotrack.test',   '$2b$10$Q4OMoSIDByv9pjH9POXSHOhSiPtS3aw5ObnGQahQ6KM/UChnRZJIK', 'collector', 0);

INSERT INTO bins (owner_id, location, waste_type, capacity_kg, current_fill_kg, status) VALUES
(1, 'Purok 3, Barangay Poblacion', 'general',    60.00, 48.50, 'active'),
(1, 'Community Garden Gate',        'organic',    40.00, 39.00, 'full'),
(1, 'Sari-sari Store Corner',       'recyclable', 50.00, 12.00, 'active');

INSERT INTO pickup_requests (bin_id, resident_id, notes) VALUES
(2, 1, 'Bin is full, please collect before the weekend.');
