import * as THREE from 'three';
import { POSE } from '../render/handPose.ts';
import type { LimbIK } from './rig.ts';

const FINGER_NAMES = [
	[ 'middle', /middle/i ], [ 'index', /index/i ], [ 'pinky', /pinky|little/i ], [ 'thumb', /thumb/i ],
] as const;
const HAND_TILT = new THREE.Quaternion().setFromAxisAngle( new THREE.Vector3( 1, 0, 0 ), POSE.tilt );
const TARGET_FORWARD = new THREE.Vector3( 0, 0, - 1 ).applyQuaternion( HAND_TILT );
const TARGET_RADIAL = new THREE.Vector3( 0, 1, 0 ).applyQuaternion( HAND_TILT );

function handBasis( forward: THREE.Vector3, radial: THREE.Vector3 ) {

	forward.normalize();
	radial.addScaledVector( forward, - radial.dot( forward ) ).normalize();
	const normal = new THREE.Vector3().crossVectors( forward, radial );
	return new THREE.Quaternion().setFromRotationMatrix( new THREE.Matrix4().makeBasis( radial, normal, forward ) );

}

export function wristAlignment( arm: LimbIK ) {

	const fingers: Partial<Record<'middle' | 'index' | 'pinky' | 'thumb', THREE.Bone>> = {};
	arm.tip.traverse( ( node ) => {

		if ( ! ( node instanceof THREE.Bone ) || node === arm.tip ) return;
		for ( const [ name, pattern ] of FINGER_NAMES ) {

			if ( ! fingers[ name ] && pattern.test( node.name ) ) fingers[ name ] = node;

		}

	} );
	const wrist = arm.tip.getWorldPosition( new THREE.Vector3() );
	const finger = fingers.middle ?? fingers.index;
	const forward = finger ? finger.getWorldPosition( new THREE.Vector3() ).sub( wrist )
		: wrist.clone().sub( arm.lower.getWorldPosition( new THREE.Vector3() ) );
	if ( forward.lengthSq() < 1e-10 ) forward.set( 0, 0, - 1 );

	// Two axes fix wrist roll as well as finger direction. Blender metarigs may
	// put finger joints below intermediate palm bones, so search the whole hand.
	let radial = new THREE.Vector3( 0, 0, 1 );
	if ( fingers.index && fingers.pinky ) {

		radial = fingers.index.getWorldPosition( radial ).sub( fingers.pinky.getWorldPosition( new THREE.Vector3() ) );

	} else if ( fingers.thumb ) {

		fingers.thumb.getWorldPosition( radial ).sub( wrist );

	}
	radial.addScaledVector( forward, - radial.dot( forward ) / forward.lengthSq() );
	if ( radial.lengthSq() < 1e-10 ) {

		if ( Math.abs( forward.y ) < forward.length() * 0.9 ) radial.set( 0, 1, 0 );
		else radial.set( 1, 0, 0 );

	}
	const source = handBasis( forward, radial );
	const target = handBasis( TARGET_FORWARD.clone(), TARGET_RADIAL.clone() );
	return target.multiply( source.invert() ).multiply( arm.tip.getWorldQuaternion( new THREE.Quaternion() ) );

}
