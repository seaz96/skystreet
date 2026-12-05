import * as THREE from 'three';

export const POSE = {
	tilt: - 0.32, // рад: кисть чуть опущена относительно луча
	offset: new THREE.Vector3( 0.03, - 0.005, 0.035 ), // центр ладони от центра кулака (оси луча, правая рука)
};
