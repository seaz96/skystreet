import * as THREE from 'three';

const ALIASES = {
	hips: [ 'hips', 'pelvis' ], head: [ 'head' ],
	leftArm: [ 'leftarm', 'leftupperarm', 'upperarml' ],
	leftForeArm: [ 'leftforearm', 'leftlowerarm', 'forearml', 'lowerarml' ],
	leftHand: [ 'lefthand', 'handl' ],
	rightArm: [ 'rightarm', 'rightupperarm', 'upperarmr' ],
	rightForeArm: [ 'rightforearm', 'rightlowerarm', 'forearmr', 'lowerarmr' ],
	rightHand: [ 'righthand', 'handr' ],
	leftUpLeg: [ 'leftupleg', 'leftupperleg', 'thighl', 'upperlegl' ],
	leftLeg: [ 'leftleg', 'leftlowerleg', 'shinl', 'calfl', 'lowerlegl' ],
	leftFoot: [ 'leftfoot', 'footl' ],
	rightUpLeg: [ 'rightupleg', 'rightupperleg', 'thighr', 'upperlegr' ],
	rightLeg: [ 'rightleg', 'rightlowerleg', 'shinr', 'calfr', 'lowerlegr' ],
	rightFoot: [ 'rightfoot', 'footr' ],
} as const;
export type HumanoidRig = Record<keyof typeof ALIASES, THREE.Bone>;

function boneName( name: string ) {

	return name.toLowerCase().replace( /^mixamorig\d*[:_]?/, '' ).replace( /[^a-z0-9]/g, '' );

}

export function findHumanoidRig( scene: THREE.Object3D ): HumanoidRig {

	// Only bones used by a visible skin qualify; unrelated helper skeletons do not.
	const bones = new Set<THREE.Bone>();
	scene.traverse( ( node ) => {

		if ( node instanceof THREE.SkinnedMesh ) for ( const bone of node.skeleton.bones ) bones.add( bone );

	} );
	const rig = {} as HumanoidRig;
	for ( const key of Object.keys( ALIASES ) as ( keyof HumanoidRig )[] ) {

		const matches = [ ...bones ].filter( ( bone ) => ( ALIASES[ key ] as readonly string[] ).includes( boneName( bone.name ) ) );
		if ( matches.length !== 1 ) throw new Error( `Не найдена однозначная кость ${key}. Нужен гуманоидный скелет Mixamo или Blender (см. инструкцию).` );
		rig[ key ] = matches[ 0 ];

	}
	const checked = new Set<THREE.Object3D>();
	for ( const bone of Object.values( rig ) ) for ( let node: THREE.Object3D | null = bone; node && ! checked.has( node ); node = node.parent ) {

		checked.add( node );
		const { x, y, z } = node.scale;
		if ( Math.min( x, y, z ) <= 0 || ! Number.isFinite( x + y + z ) || Math.max( x, y, z ) / Math.min( x, y, z ) > 1.0001 ) {

			throw new Error( 'Примените неравномерный или зеркальный масштаб скелета в редакторе перед экспортом GLB.' );

		}

	}
	const descendant = ( child: THREE.Object3D, parent: THREE.Object3D ) => {

		for ( let p = child.parent; p; p = p.parent ) if ( p === parent ) return true;
		return false;

	};
	for ( const side of [ 'left', 'right' ] as const ) {

		for ( const chain of [ [ rig[ `${side}Arm` ], rig[ `${side}ForeArm` ], rig[ `${side}Hand` ] ],
			[ rig[ `${side}UpLeg` ], rig[ `${side}Leg` ], rig[ `${side}Foot` ] ] ] ) {

			if ( ! descendant( chain[ 0 ], rig.hips ) || ! descendant( chain[ 1 ], chain[ 0 ] ) || ! descendant( chain[ 2 ], chain[ 1 ] ) ) {

				throw new Error( 'Некорректная иерархия скелета: руки и ноги должны быть цепочками костей под hips/pelvis.' );

			}

		}

	}
	if ( ! descendant( rig.head, rig.hips ) ) throw new Error( 'Кость head должна быть потомком hips/pelvis.' );
	return rig;

}

// Analytic two-bone IK: no iterative solver, allocations or animation mixer per frame.
// Rest directions are read in world space, so bone roll and A/T poses may differ.
export class LimbIK {

	private start = new THREE.Vector3();
	private middle = new THREE.Vector3();
	private end = new THREE.Vector3();
	private direction = new THREE.Vector3();
	private bend = new THREE.Vector3();
	private joint = new THREE.Vector3();
	private from = new THREE.Vector3();
	private to = new THREE.Vector3();
	private rotation = new THREE.Quaternion();
	private parentRotation = new THREE.Quaternion();
	private worldRotation = new THREE.Quaternion();

	constructor( readonly upper: THREE.Bone, readonly lower: THREE.Bone, readonly tip: THREE.Bone ) {}

	private aim( bone: THREE.Bone, from: THREE.Vector3, to: THREE.Vector3 ) {

		if ( from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10 ) return;
		this.rotation.setFromUnitVectors( from.normalize(), to.normalize() );
		bone.getWorldQuaternion( this.worldRotation );
		bone.parent!.getWorldQuaternion( this.parentRotation ).invert();
		bone.quaternion.copy( this.parentRotation ).multiply( this.rotation ).multiply( this.worldRotation );
		bone.updateWorldMatrix( false, true );

	}

	solve( target: THREE.Vector3, pole: THREE.Vector3 ) {

		this.upper.getWorldPosition( this.start );
		this.lower.getWorldPosition( this.middle );
		this.tip.getWorldPosition( this.end );
		const a = this.start.distanceTo( this.middle ), b = this.middle.distanceTo( this.end );
		if ( Math.min( a, b ) < 1e-5 ) return;
		this.direction.subVectors( target, this.start );
		const distance = this.direction.length();
		if ( distance < 1e-6 ) this.direction.set( 0, - 1, 0 );
		else this.direction.divideScalar( distance );
		const reach = THREE.MathUtils.clamp( distance, Math.abs( a - b ) + 1e-6, a + b - 1e-6 );
		const along = ( a * a - b * b + reach * reach ) / ( 2 * reach );
		this.bend.copy( pole ).addScaledVector( this.direction, - pole.dot( this.direction ) );
		if ( this.bend.lengthSq() < 1e-8 ) {

			this.bend.set( Math.abs( this.direction.x ) < 0.9 ? 1 : 0, Math.abs( this.direction.x ) < 0.9 ? 0 : 1, 0 );
			this.bend.addScaledVector( this.direction, - this.bend.dot( this.direction ) );

		}
		this.bend.normalize();
		this.joint.copy( this.start ).addScaledVector( this.direction, along )
			.addScaledVector( this.bend, Math.sqrt( Math.max( 0, a * a - along * along ) ) );
		this.aim( this.upper, this.from.subVectors( this.middle, this.start ), this.to.subVectors( this.joint, this.start ) );
		this.lower.getWorldPosition( this.middle );
		this.tip.getWorldPosition( this.end );
		this.joint.copy( this.start ).addScaledVector( this.direction, reach );
		this.aim( this.lower, this.from.subVectors( this.end, this.middle ), this.to.subVectors( this.joint, this.middle ) );

	}

}
